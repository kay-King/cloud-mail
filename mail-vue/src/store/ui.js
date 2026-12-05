import { defineStore } from 'pinia'

export const useUiStore = defineStore('ui', {
    state: () => ({
        asideShow: window.innerWidth > 1024,
        accountShow: false,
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
        // 视口够宽（≥1024，与侧边栏断点一致：侧边栏 260 + 列表 380 + 正文栏约 384）；
        // 平板横屏等宽屏触屏设备靠它开三栏
        wideViewport: window.matchMedia('(min-width: 1024px)').matches,
    }),
    getters: {
        // 三栏可用条件：有鼠标或视口够宽，满足一个即可（开关按钮按它显隐）
        canThreePane: (state) => state.finePointer || state.wideViewport,
        isThreePane: (state) => state.readingPane && (state.finePointer || state.wideViewport),
    },
    actions: {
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
        pick: ['accountShow','dark','brand','readingPane'],
    },
})
