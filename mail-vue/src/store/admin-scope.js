import { defineStore } from 'pinia'

// 管理区下钻状态（全部邮件 / 全部附件共用）：选中用户后，他的邮箱同时出现在
// 左侧边栏里（像个人区的文件夹组），点侧栏邮箱切换；页面顶部的胶囊只在
// 侧边栏收起/手机抽屉关闭时显示，两处切换的是同一个 accountId。
export const useAdminScopeStore = defineStore('admin-scope', {
    state: () => ({
        user: null,
        accounts: [],
        accountId: 0,
        countType: 'email',
    }),
    actions: {
        setScope({user, accounts, accountId, countType}) {
            this.user = user
            this.accounts = accounts
            this.accountId = accountId
            this.countType = countType
        },
        setAccountId(accountId) {
            this.accountId = accountId
        },
        clear() {
            this.user = null
            this.accounts = []
            this.accountId = 0
        },
    },
})
