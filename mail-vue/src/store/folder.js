import { defineStore } from 'pinia'
import { folderList } from '@/request/folder.js'

// 自定义文件夹（当前邮箱账号的）：列表 + 每文件夹未读数，存在这里供侧边栏、
// 移动菜单、文件夹视图共用；切账号时按新账号重拉
export const useFolderStore = defineStore('folder', {
    state: () => ({
        folders: [],
        accountId: 0,
        loading: false,
        loadPromise: null,
    }),
    getters: {
        byId: (state) => (id) => state.folders.find(f => f.folderId === Number(id)),
    },
    actions: {
        // 切账号/首次进侧边栏时拉列表；进行中时复用同一个请求
        async load(accountId) {
            const id = Number(accountId) || 0
            if (!id) {
                this.folders = []
                this.accountId = 0
                return []
            }
            if (this.loadPromise && this.accountId === id) {
                return this.loadPromise
            }
            this.accountId = id
            this.loading = true
            this.loadPromise = (async () => {
                try {
                    const data = await folderList(id)
                    this.folders = Array.isArray(data) ? data : []
                    return this.folders
                } catch (e) {
                    // 拉不到就当没有文件夹，别让侧边栏报错（旧版服务端没这接口时也一样）
                    console.error('load folders failed', e)
                    this.folders = []
                    return []
                } finally {
                    this.loading = false
                    this.loadPromise = null
                }
            })()
            return this.loadPromise
        },
        // 只刷新未读数与列表（移动邮件、标已读后调）；进行中时复用同一个请求
        async refresh() {
            if (!this.accountId) return []
            return this.load(this.accountId)
        },
    },
})
