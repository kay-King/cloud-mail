import {computed} from 'vue'
import {useRoute} from 'vue-router'
import {useEmailStore} from '@/store/email'

// fork 的文件夹路由是 /folder/:id（文件夹名不进路由），上游是 /folder/:folderName。
// 合并后路由保留 fork 版，这里按 id 匹配；同时兼容 folderName 参数，
// folderRoute 传 id 或名称（改名后按新名称在 store 里查 id）都能生成 fork 路由。

// 浏览器会把单独的 . 和 .. 当作相对路径，给它们和以 ~ 开头的名称加转义前缀。
function folderParam(name: string) {
    return name === '.' || name === '..' || name.startsWith('~') ? '~' + name : name
}

export function folderRoute(nameOrId: string | number) {
    if (typeof nameOrId === 'number') {
        return {name: 'folder', params: {id: nameOrId}}
    }
    const folder = useEmailStore().folders.find(item => item.name === nameOrId)
    return {name: 'folder', params: {id: folder?.folderId ?? nameOrId}}
}

export function useCurrentFolder() {
    const route = useRoute()
    const store = useEmailStore()
    return computed(() => {
        if (route.name !== 'folder') return undefined
        if (route.params.id !== undefined) {
            return store.folders.find(item => item.folderId === Number(route.params.id))
        }
        return store.folders.find(item => folderParam(item.name) === route.params.folderName)
    })
}
