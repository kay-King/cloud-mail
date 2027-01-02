import { defineStore } from 'pinia'
import { folderList } from '@/request/folder'
import type { FolderRow } from '@/types/folder'

// 临时文件夹 id：负数递减，永不与服务端真实 id（正数）撞上
let tempSeq = 0

// 自定义文件夹（当前邮箱账号的）：列表 + 每文件夹未读数，存在这里供侧边栏、
// 移动菜单、文件夹视图共用；切账号时按新账号重拉
export const useFolderStore = defineStore('folder', {
    state: () => ({
        folders: [] as FolderRow[],
        accountId: 0,
        loading: false,
        loadPromise: null as Promise<FolderRow[]> | null,
        // 乐观删除进行中的文件夹 id：load() 重拉时先把它们滤掉，否则路由切换
        // 触发的 refresh 会把刚删掉的行又从服务端拉回来闪一下；删除成功同步
        // 过列表后由 confirmRemoved() 清掉，失败时由 restoreAt() 清掉
        hiddenIds: [] as number[],
    }),
    getters: {
        byId: (state) => (id: number | string) => state.folders.find(f => f.folderId === Number(id)),
    },
    actions: {
        // 切账号/首次进侧边栏时拉列表；进行中时复用同一个请求
        async load(accountId?: number | string) {
            const id = Number(accountId) || 0
            if (!id) {
                this.folders = []
                this.accountId = 0
                return []
            }
            if (this.loadPromise && this.accountId === id) {
                return this.loadPromise
            }
            // 切账号：上一个账号的乐观状态全部作废
            if (this.accountId !== id) {
                this.hiddenIds = []
            }
            this.accountId = id
            this.loading = true
            this.loadPromise = (async () => {
                try {
                    const data = await folderList(id)
                    const list = Array.isArray(data) ? data : []
                    // 乐观删除进行中的行：服务端还留着，先滤掉，别闪回来；
                    // 乐观新建的临时行：服务端还没有，拼回去，别闪没了
                    const pending = this.folders.filter(f => f._pending)
                    this.folders = [
                        ...list.filter(f => !this.hiddenIds.includes(f.folderId)),
                        ...pending.filter(t => !list.some(f => f.folderId === t.folderId)),
                    ]
                    return this.folders
                } catch (e) {
                    // 拉不到就保留现有列表，别让侧边栏报错（旧版服务端没这接口时也一样）；
                    // 尤其不能清空——乐观新建的临时行正在这里
                    console.error('load folders failed', e)
                    return this.folders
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
        // 乐观新建：先在侧边栏插一行（_pending），接口回来后用真实行替换
        addOptimistic(name: string) {
            const temp: FolderRow = { folderId: --tempSeq, name, unread: 0, sort: 0, _pending: true }
            this.folders = [...this.folders, temp]
            return temp
        },
        // 新建接口回来：临时行换成服务端返回的真实行（找不到时什么都不做，
        // 可能是 load() 已经用服务端列表替换过了）
        replaceTemp(tempId: number, real: FolderRow) {
            const i = this.folders.findIndex(f => f.folderId === tempId)
            if (i >= 0) this.folders.splice(i, 1, { ...real, unread: 0 })
        },
        // 新建失败：撤回临时行
        removeTemp(tempId: number) {
            this.folders = this.folders.filter(f => f.folderId !== tempId)
        },
        // 乐观删除：先从侧边栏拿掉并记进 hiddenIds，返回原行与位置，失败时插回去
        removeOptimistic(folderId: number | string) {
            const id = Number(folderId)
            const i = this.folders.findIndex(f => f.folderId === id)
            if (i < 0) return null
            const [folder] = this.folders.splice(i, 1)
            if (!this.hiddenIds.includes(id)) this.hiddenIds.push(id)
            return { folder, index: i }
        },
        // 删除失败：把行插回原位置，并从 hiddenIds 里放出来
        restoreAt(folder: FolderRow, index: number) {
            this.hiddenIds = this.hiddenIds.filter(id => id !== folder.folderId)
            const folders = [...this.folders]
            folders.splice(Math.min(index, folders.length), 0, folder)
            this.folders = folders
        },
        // 删除成功且已同步过列表：hiddenIds 里的 id 可以清掉了
        confirmRemoved(folderId: number | string) {
            this.hiddenIds = this.hiddenIds.filter(id => id !== Number(folderId))
        },
    },
})
