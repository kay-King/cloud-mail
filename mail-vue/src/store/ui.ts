import type { FolderRow } from '@/types/folder'
import type { EmailRow, MailForm } from '@/types/email'
import type { NoticeSettings } from '@/types/setting'
import { defineStore } from 'pinia'

interface Writer {
    open(): void
    openDraft(draft: MailForm): void
    openReply(email: EmailRow): void
    openForward(email: EmailRow): void
    openTo(email: string): void
    openWithAttachments(files: MailForm['attachments']): void
}


export const useUiStore = defineStore('ui', {
    state: () => ({
        asideShow: window.innerWidth > 1024,
        // 侧边栏手动状态：null=还没手动点过（按宽度默认），true/false=用户点菜单按钮定下的，持久化记住
        asideManual: null as boolean | null,
        // 文件夹组展开状态：null=还没手动点过（默认折叠），true/false=用户点组头定下的，持久化记住
        foldersExpanded: null as boolean | null,
        // null 表示用户尚未选择，按当前页面决定是否展开（上游 moreOpen/foldersOpen，与 fork 的 foldersExpanded 并存）。
        moreOpen: null as boolean | null,
        foldersOpen: null as boolean | null,
        accountShow: false,
        // 文件夹编辑弹窗（新建/重命名）：id 为上游重命名目标（null=新建），emailIds 是建好后要移进去的邮件，
        // accountId 是文件夹所属账号（fork 按账号分），onDone 是移完后的回调（如详情页返回列表）
        folderEditor: { open: false, id: null as number | null, name: '', emailIds: [] as number[], accountId: 0, onDone: null as (() => void) | null },
        backgroundLoading: true,
        changeNotice: 0,
        writerRef: null as Writer | null,
        changePreview: 0,
        previewData: {} as Partial<NoticeSettings>,
        key: 0,
        dark: false,
        // 界面主题（品牌风）：default 默认 / gmail / outlook / qq / apple，与深浅 dark 正交
        brand: 'default',
        asideCount: {
            email: 0,
            send: 0,
            sysEmail: 0
        },
        // 三栏阅读：默认开，点邮件正文直接在右边打开；有鼠标或视口够宽（平板横屏）时可用
        readingPane: true,
        finePointer: window.matchMedia('(pointer: fine)').matches,
        // 视口够宽（≥1024，与侧边栏断点一致：侧边栏 220 + 列表 380 + 正文栏约 384）；
        // 平板横屏等宽屏触屏设备靠它开三栏
        wideViewport: window.matchMedia('(min-width: 1024px)').matches,
    }),
    getters: {
        // 三栏可用条件：有鼠标或视口够宽，满足一个即可（开关按钮按它显隐）
        canThreePane: (state) => state.finePointer || state.wideViewport,
        isThreePane: (state) => state.readingPane && (state.finePointer || state.wideViewport),
    },
    actions: {
        // 菜单按钮手动收起/展开：记下手动状态（持久化），之后 resize/刷新都不改回去
        toggleAside() {
            this.asideShow = !this.asideShow
            this.asideManual = this.asideShow
        },
        // 启动时定侧边栏初始状态：窄屏（抽屉模式）一律收起别盖屏，哪怕存的是展开；
        // 宽屏用手动状态，没手动过按宽度默认展开
        initAside() {
            this.asideShow = window.innerWidth > 1024 ? (this.asideManual ?? true) : false
        },
        // 两种调用并存：fork openFolderEditor(emailIds, accountId, onDone) 新建并移动；
        // 上游 openFolderEditor(folder|null, emailIds) 新建/重命名（folder-menu、aside 文件夹菜单）。
        openFolderEditor(
            folderOrEmailIds: FolderRow | number[] | null = null,
            emailIdsOrAccountId: number[] | number = [],
            onDone: (() => void) | null = null
        ) {
            if (Array.isArray(folderOrEmailIds)) {
                this.folderEditor = {
                    open: true, id: null, name: '', emailIds: folderOrEmailIds,
                    accountId: typeof emailIdsOrAccountId === 'number' ? emailIdsOrAccountId : 0, onDone
                }
            } else {
                this.folderEditor = {
                    open: true, id: folderOrEmailIds?.folderId ?? null, name: folderOrEmailIds?.name ?? '',
                    emailIds: Array.isArray(emailIdsOrAccountId) ? emailIdsOrAccountId : [],
                    accountId: 0, onDone
                }
            }
        },
        showNotice() {
            this.changeNotice ++
        },
        previewNotice(data: NoticeSettings) {
            this.previewData = data
            this.changePreview ++
        },
        // finePointer 会话内也要跟着变（二合一设备接/拔鼠标、平板接键盘），否则复选框/三栏/头像的显示逻辑须刷新才生效；
        // wideViewport 同理：窗口拉宽/拉窄跨过 1024 时三栏实时开关，不用刷新
        initPointerListener() {
            const mq = window.matchMedia('(pointer: fine)')
            const sync = () => { this.finePointer = mq.matches }
            if (typeof mq.addEventListener === 'function') {
                mq.addEventListener('change', sync)
            } else if (typeof mq.addListener === 'function') {
                mq.addListener(sync)
            }
            const mqWide = window.matchMedia('(min-width: 1024px)')
            const syncWide = () => { this.wideViewport = mqWide.matches }
            if (typeof mqWide.addEventListener === 'function') {
                mqWide.addEventListener('change', syncWide)
            } else if (typeof mqWide.addListener === 'function') {
                mqWide.addListener(syncWide)
            }
        }
    },
    persist: {
        pick: ['accountShow','dark','brand','readingPane','asideManual','foldersExpanded','moreOpen','foldersOpen'],
    },
})
