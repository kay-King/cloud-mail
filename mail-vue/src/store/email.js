import {emailDetail} from '@/request/email.js'
import { defineStore } from 'pinia'
import { nextTick } from 'vue'
import { EmailUnreadEnum } from '@/enums/email-enum.js'
import { proxyEmailImages } from '@/utils/email-html.js'

// deleteIds 暂存集合：deleteIds 是全站「归属变更」信号，同一 tick 内多次直接赋值会
// 合并成一次 watch 回调，后赋的值盖掉先赋的（F5）。push 时先并入集合再整体赋值，
// 下一个 tick 清掉集合（watch 在 flush 里跑，nextTick 在 flush 之后，清集合不影响已赋值的数组）
const pendingDeleteIds = new Set();

// 详情缓存只在内存里（上游 6df07b0）：正文绝不写 localStorage/IndexedDB 跨会话存，
// 关掉网页下次打开就是新的（用户 2026-11-20 定）。上限 50 封，LRU 淘汰。
const DETAIL_LIMIT = 50
const detailKey = (id, admin) => admin ? 'admin:' + id : 'mail:' + id

export const useEmailStore = defineStore('email', {
    state: () => ({
        deleteIds: 0,
        // 乐观更新（上游 4ebc26d）：操作进行中的邮件先从列表隐藏/先变状态，
        // 请求失败时清掉标记、行自动回来。只在内存，不持久化
        pendingRemovals: new Map(),
        pendingReads: new Map(),
        pendingMoves: new Map(),
        // 详情页删除的撤销交接：详情页删成功后写 {view, items, ts}，对应列表收到后弹撤销提示条
        pendingUndo: null,
        starScroll: null,
        spamScroll: null,
        emailScroll: null,
        folderScroll: null,
        cancelStarEmailId: 0,
        addStarEmailId: 0,
        lastListRoute: null,
        contentData: {
            email: null,
            delType: null,
            showStar: true,
            showReply: true,
            showUnread: false,
            showSpam: false
        },
        sendScroll: null,
        allEmailScroll: null,
        // 正文和进行中的请求只保留在内存中。
        details: new Map(),
        detailRequests: new Map(),
        // 各邮箱视图独立的搜索条件（草稿/星标/回收站/垃圾/文件夹，上游 dfe9d91）：
        // key 为视图名或 folder:<id>，互不串扰（以前回收站/文件夹共用收件箱的搜索条件）
        mailboxSearches: {},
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
        pushDeleteIds(ids) {
            const list = Array.isArray(ids) ? ids : [ids];
            // 归属变更（删/移/标垃圾等）后内存详情作废，避免打开时看到旧状态（上游 6df07b0 removeDetails）
            this.removeDetails(list);
            list.forEach(id => pendingDeleteIds.add(id));
            this.deleteIds = [...pendingDeleteIds];
            nextTick(() => pendingDeleteIds.clear());
        },
        mailboxSearch(key) {
            const searches = this.mailboxSearches
            const empty = {text: '', type: 'subject', startDate: '', endDate: ''}
            return {
                get searchParams() { return searches[key] ?? empty },
                setSearchParams(params) { searches[key] = {...(searches[key] ?? empty), ...params} }
            }
        },
        setSearchParams(params) {
            this.searchParams = {
                ...this.searchParams,
                ...params,
            }
        },
        cachedDetail(emailId, admin = false) {
            return this.details.get(detailKey(emailId, admin))
        },
        async loadDetail(emailId, admin = false, prefetch = false) {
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
            const request = emailDetail(emailId, admin, controller.signal, prefetch).then(detail => {
                // 切换账号或删除邮件后，丢弃尚未完成的旧请求。
                if (controller.signal.aborted) return null
                if (detail.content) {
                    // 缓存的 HTML 尚未清理，展示或引用到编辑器时再清理。
                    detail.content = proxyEmailImages(detail.content, detail.emailId)
                }
                if (!detail.attList) detail.attList = []
                this.details.set(key, detail)
                if (this.details.size > DETAIL_LIMIT) this.details.delete(this.details.keys().next().value)
                return this.details.get(key)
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
            this.details.clear()
            for (const {controller} of this.detailRequests.values()) controller.abort()
            this.detailRequests.clear()
        },
        removeDetails(ids) {
            for (const id of (Array.isArray(ids) ? ids : [ids])) {
                for (const key of [detailKey(id, false), detailKey(id, true)]) {
                    this.details.delete(key)
                    this.detailRequests.get(key)?.controller.abort()
                    this.detailRequests.delete(key)
                }
            }
        },
        // 同一封邮件的摘要、详情和各列表分别缓存，切换星标或标为已读时一并更新。
        updateCachedEmail(emailId, changes) {
            for (const admin of [false, true]) {
                const detail = this.details.get(detailKey(emailId, admin))
                if (detail) Object.assign(detail, changes)
            }
            if (this.contentData.email?.emailId === emailId) Object.assign(this.contentData.email, changes)
            const scrolls = [this.emailScroll, this.folderScroll, this.starScroll, this.sendScroll, this.allEmailScroll, this.spamScroll]
            for (const scroll of scrolls) {
                const item = scroll?.emailList?.find(e => e.emailId === emailId)
                if (item) Object.assign(item, changes)
            }
        },
        markListRead(emailId) {
            const scrolls = [this.emailScroll, this.folderScroll, this.starScroll, this.sendScroll, this.allEmailScroll, this.spamScroll]
            for (const scroll of scrolls) {
                const list = scroll?.emailList
                if (!list?.length) continue
                const item = list.find(e => e.emailId === emailId)
                if (item) item.unread = EmailUnreadEnum.READ
            }
        },
        // 详情页标为未读的镜像：把各列表里同一封的本地状态改回未读（跟 markListRead 一对）
        markListUnread(emailId) {
            const scrolls = [this.emailScroll, this.folderScroll, this.starScroll, this.sendScroll, this.allEmailScroll, this.spamScroll]
            for (const scroll of scrolls) {
                const list = scroll?.emailList
                if (!list?.length) continue
                const item = list.find(e => e.emailId === emailId)
                if (item) item.unread = EmailUnreadEnum.UNREAD
            }
        },
        // 远端星标同步：把各列表里同一封的星标状态改掉（跟 markListRead 一对）；
        // 星标视图的成员变化（多一行/少一行）由调用方 refreshList 重拉
        markListStar(emailId, starred) {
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
