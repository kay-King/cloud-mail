import type { EmailDetailVo } from '@entity/vo/email'
import type { EmailRow, LatestEmail, ReadFlag, SearchParams } from '@/types/email'
import type { FolderRow } from '@/types/folder'
import { emailConst } from '@entity-const'
import {emailMessage} from '@/request/email'
import {folderList} from '@/request/folder'
import { defineStore } from 'pinia'
import { nextTick } from 'vue'
import { proxyEmailImages } from '@/utils/email-html'

export type RemovalAction = 'move' | 'restore' | 'trashDelete' | 'physics'
type MailChange =
    | { action: RemovalAction; ids: number[] }
    | { action: 'read'; ids: number[]; unread: ReadFlag }
    | { action: 'moveToFolder'; ids: number[]; folderId: number }

export interface MailScroll {
    emailList: EmailRow[]
    firstLoad: boolean
    loading: boolean
    latestEmail?: LatestEmail | null
    refreshList(): void
    addItem(email: EmailRow): void
    deleteEmail(ids: number[]): void
    // fork 列表组件额外暴露的方法（草稿/全部邮件等视图用）
    handleList?(list: EmailRow[]): void
    silentRefresh?(): void
}

interface DetailRequest {
    request: Promise<EmailDetailVo | null>
    controller: AbortController
    prefetch: boolean
}

// deleteIds 暂存集合：deleteIds 是全站「归属变更」信号，同一 tick 内多次直接赋值会
// 合并成一次 watch 回调，后赋的值盖掉先赋的（F5）。push 时先并入集合再整体赋值，
// 下一个 tick 清掉集合（watch 在 flush 里跑，nextTick 在 flush 之后，清集合不影响已赋值的数组）
const pendingDeleteIds = new Set<number>();

// 详情缓存只在内存里（上游 6df07b0）：正文绝不写 localStorage/IndexedDB 跨会话存，
// 关掉网页下次打开就是新的（用户 2026-11-20 定）。上限 50 封，LRU 淘汰。
const DETAIL_LIMIT = 50
const detailKey = (id: number, admin: boolean) => admin ? 'admin:' + id : 'mail:' + id

export const useEmailStore = defineStore('email', {
    state: () => ({
        // fork 全站「归属变更」信号（pushDeleteIds 发出，email-scroll 监听拼行）
        deleteIds: [] as number[],
        // 上游详情缓存/归属变更信号（useMailActions、useMailDetail 用），与 fork 信号并存
        currentDetail: null as {key: string; userId: number; email: EmailDetailVo} | null,
        details: new Map<string, EmailDetailVo>(),
        detailRequests: new Map<string, DetailRequest>(),
        mailChange: null as MailChange | null,
        // 乐观更新：操作进行中的邮件先从列表隐藏/先变状态，请求失败时清掉标记、行自动回来。只在内存，不持久化
        pendingRemovals: new Map<number, RemovalAction>(),
        pendingReads: new Map<number, ReadFlag>(),
        pendingMoves: new Map<number, number>(),
        // 详情页删除的撤销交接：详情页删成功后写 {view, items, ts}，对应列表收到后弹撤销提示条
        pendingUndo: null as {view: string; items: {emailId: number; email: EmailRow; index: number}[]; ts: number} | null,
        folders: [] as FolderRow[],
        foldersLoaded: false,
        folderScrolls: {} as Record<number, MailScroll | null>,
        // 各邮箱视图独立的搜索条件：key 为视图名或 folder:<id>，互不串扰
        mailboxSearches: {} as Record<string, Required<SearchParams>>,
        starScroll: null as MailScroll | null,
        trashScroll: null as MailScroll | null,
        spamScroll: null as MailScroll | null,
        emailScroll: null as MailScroll | null,
        folderScroll: null as MailScroll | null,
        cancelStarEmailId: 0,
        addStarEmailId: 0,
        lastListRoute: null as string | null,
        contentData: {
            email: null as EmailRow | null,
            delType: null as 'logic' | 'physics' | 'trash' | 'spam' | null,
            showStar: true,
            showReply: true,
            showUnread: false,
            showSpam: false
        },
        sendScroll: null as MailScroll | null,
        allEmailScroll: null as MailScroll | null,
        searchParams: {
            text: '',
            type: 'subject',
            startDate: '',
            endDate: '',
        },
    }),
    persist: {
        pick: ['contentData'],
        // 正文/附件/摘要不进 localStorage：刷新后靠 emailId 重新拉详情（用户跨会话不缓存邮件正文）
        omit: ['contentData.email.content', 'contentData.email.text', 'contentData.email.attList', 'contentData.email.summary'],
    },
    actions: {
        // 发归属变更信号：同一 tick 内的多次 push 合并成一个数组发出去，不互相覆盖
        pushDeleteIds(ids: number | number[]) {
            const list = Array.isArray(ids) ? ids : [ids];
            // 归属变更（删/移/标垃圾等）后内存详情作废，避免打开时看到旧状态
            this.removeDetails(list);
            list.forEach(id => pendingDeleteIds.add(id));
            this.deleteIds = [...pendingDeleteIds];
            nextTick(() => pendingDeleteIds.clear());
        },
        mailboxSearch(key: string) {
            const searches = this.mailboxSearches
            const empty: Required<SearchParams> = {text: '', type: 'subject', startDate: '', endDate: ''}
            return {
                get searchParams() { return searches[key] ?? empty },
                // fork 部分更新合并（上游是整表替换；调用方传全量时两者等价）
                setSearchParams(params: SearchParams) { searches[key] = {...(searches[key] ?? empty), ...params} as Required<SearchParams> }
            }
        },
        async loadFolders(accountId?: number) {
            if (!accountId) return
            const folders = await folderList(accountId)
            this.folders = folders
            this.foldersLoaded = true
        },
        setSearchParams(params: SearchParams) {
            this.searchParams = {
                ...this.searchParams,
                ...params,
            }
        },
        // 当前打开的详情只放内存（fork 规矩：正文不跨会话持久化，不进 persist pick）。
        openDetail(emailId: number | undefined, admin: boolean, userId?: number) {
            if (!emailId || !userId) return
            const key = detailKey(emailId, admin)
            const saved = this.currentDetail
            let detail = this.details.get(key)
            if (!detail && saved?.userId === userId && saved.key === key) {
                detail = saved.email
                this.details.set(key, detail)
            }
            this.currentDetail = detail ? {key, userId, email: detail} : null
            return detail
        },
        cachedDetail(emailId: number, admin = false) {
            return this.details.get(detailKey(emailId, admin))
        },
        async loadDetail(emailId: number, admin = false, prefetch = false): Promise<EmailDetailVo | null> {
            const key = detailKey(emailId, admin)
            const cached = this.details.get(key)
            if (cached) {
                // 最近打开的邮件移到末尾，优先淘汰最久未访问的正文。
                this.details.delete(key)
                this.details.set(key, cached)
                return cached
            }
            const pending = this.detailRequests.get(key)
            if (pending) {
                // 静默预取失败后用户真点了，正常重试一次（带错误提示）
                if (pending.prefetch && !prefetch) {
                    return pending.request.catch(() => this.loadDetail(emailId, admin))
                }
                return pending.request
            }

            const controller = new AbortController()
            const request = emailMessage(emailId, admin, controller.signal, prefetch).then(detail => {
                // 切换账号或删除邮件后，丢弃尚未完成的旧请求。
                if (controller.signal.aborted) return null
                if (detail.content) {
                    // 缓存的 HTML 尚未清理，展示或引用到编辑器时再清理。
                    detail.content = proxyEmailImages(detail.content, detail.emailId)
                }
                if (!detail.attList) detail.attList = []
                this.details.set(key, detail)
                if (this.details.size > DETAIL_LIMIT) {
                    const oldest = this.details.keys().next()
                    if (!oldest.done) this.details.delete(oldest.value)
                }
                return this.details.get(key) ?? null
            }).catch(error => {
                if (controller.signal.aborted) return null
                throw error
            }).finally(() => {
                if (this.detailRequests.get(key)?.request === request) this.detailRequests.delete(key)
            })
            this.detailRequests.set(key, {request, controller, prefetch})
            return request
        },
        clearDetails() {
            this.currentDetail = null
            this.details.clear()
            for (const {controller} of this.detailRequests.values()) controller.abort()
            this.detailRequests.clear()
        },
        removeDetails(ids: number | number[]) {
            for (const id of (Array.isArray(ids) ? ids : [ids])) {
                for (const key of [detailKey(id, false), detailKey(id, true)]) {
                    if (this.currentDetail?.key === key) this.currentDetail = null
                    this.details.delete(key)
                    this.detailRequests.get(key)?.controller.abort()
                    this.detailRequests.delete(key)
                }
            }
        },
        // 同一封邮件的摘要、详情和各列表分别缓存，切换星标或标为已读时一并更新。
        updateCachedEmail(emailId: number, changes: Partial<EmailRow>) {
            for (const admin of [false, true]) {
                const detail = this.details.get(detailKey(emailId, admin))
                if (detail) Object.assign(detail, changes)
            }
            if (this.contentData.email?.emailId === emailId) Object.assign(this.contentData.email, changes)
            const scrolls = [this.emailScroll, this.folderScroll, this.starScroll, this.sendScroll, this.allEmailScroll, this.spamScroll, this.trashScroll, ...Object.values(this.folderScrolls)]
            for (const scroll of scrolls) {
                const item = scroll?.emailList?.find(e => e.emailId === emailId)
                if (item) Object.assign(item, changes)
            }
        },
        markListRead(emailId: number) {
            const scrolls = [this.emailScroll, this.folderScroll, this.starScroll, this.sendScroll, this.allEmailScroll, this.spamScroll]
            for (const scroll of scrolls) {
                const list = scroll?.emailList
                if (!list?.length) continue
                const item = list.find(e => e.emailId === emailId)
                if (item) item.unread = emailConst.unread.READ
            }
        },
        // 详情页标为未读的镜像：把各列表里同一封的本地状态改回未读（跟 markListRead 一对）
        markListUnread(emailId: number) {
            const scrolls = [this.emailScroll, this.folderScroll, this.starScroll, this.sendScroll, this.allEmailScroll, this.spamScroll]
            for (const scroll of scrolls) {
                const list = scroll?.emailList
                if (!list?.length) continue
                const item = list.find(e => e.emailId === emailId)
                if (item) item.unread = emailConst.unread.UNREAD
            }
        },
        // 远端星标同步：把各列表里同一封的星标状态改掉（跟 markListRead 一对）；
        // 星标视图的成员变化（多一行/少一行）由调用方 refreshList 重拉
        markListStar(emailId: number, starred: boolean) {
            const scrolls = [this.emailScroll, this.folderScroll, this.starScroll, this.sendScroll, this.allEmailScroll, this.spamScroll]
            for (const scroll of scrolls) {
                const list = scroll?.emailList
                if (!list?.length) continue
                const item = list.find(e => e.emailId === emailId)
                if (item) item.isStar = starred ? 1 : 0
            }
        },
    },
})
