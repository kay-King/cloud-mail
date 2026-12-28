import { defineStore } from 'pinia'

export const useUiStore = defineStore('ui', {
    state: () => ({
        asideShow: window.innerWidth > 1024,
        // 侧边栏手动状态：null=还没手动点过（按宽度默认），true/false=用户点菜单按钮定下的，持久化记住
        asideManual: null,
        // 文件夹组展开状态：null=还没手动点过（默认折叠），true/false=用户点组头定下的，持久化记住
        foldersExpanded: null,
        accountShow: false,
        // 新建文件夹弹窗（右键/移动菜单入口，上游 ee25962）：emailIds 是建好后要移进去的邮件，
        // accountId 是文件夹所属账号（fork 按账号分），onDone 是移完后的回调（如详情页返回列表）
        folderEditor: { open: false, name: '', emailIds: [], accountId: 0, onDone: null },
        backgroundLoading: true,
        changeNotice: 0,
        writerRef: null,
        changePreview: 0,
        previewData: {},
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
        openFolderEditor(emailIds = [], accountId = 0, onDone = null) {
            this.folderEditor = { open: true, name: '', emailIds, accountId, onDone }
        },
        showNotice() {
            this.changeNotice ++
        },
        previewNotice(data) {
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
        pick: ['accountShow','dark','brand','readingPane','asideManual','foldersExpanded'],
    },
})
