import type { FolderIdDto, FolderSortDto } from '@entity/dto/folder'
import type { FolderRow } from '@/types/folder'
import http from '@/axios/index'
import { markLocalOp, unmarkLocalOp } from '@/websocket/remote-op'

// 自定义文件夹（按邮箱账号分）。fork 签名带 accountId；上游无参调用兼容（accountId 可选）。
export function folderList(accountId?: number) {
    return http.get<FolderRow[]>('/folder/list', {params: {accountId}})
}

// fork: folderAdd(accountId, name)，返回新建文件夹对象（含 folderId）；
// 上游: folderAdd(name)。两种签名都兼容。
export function folderAdd(accountId: number, name: string): Promise<FolderRow>
export function folderAdd(name: string): Promise<FolderRow>
export function folderAdd(accountIdOrName: number | string, name?: string) {
    const body = typeof accountIdOrName === 'number'
        ? {accountId: accountIdOrName, name}
        : {name: accountIdOrName}
    return http.post<FolderRow>('/folder/add', body)
}

// fork 改名接口为 /folder/rename；上游 folderUpdate(/folder/update) 保留为别名走 fork 接口。
export function folderRename(folderId: number, name: string) {
    return http.put('/folder/rename', {folderId, name})
}

export const folderUpdate = folderRename

export function folderSort(folderId: number, direction: FolderSortDto['direction']) {
    return http.put('/folder/sort', {folderId, direction} satisfies FolderSortDto)
}

export function folderDelete(folderId: number) {
    // 返回回流到收件箱的邮件 id（前端据此发归属信号/重拉）
    return http.delete<{ emailIds?: number[] }>('/folder/delete', {params: {folderId} satisfies FolderIdDto})
}

// 批量移动邮件：folderId=0 移回收件箱；成功后返回 { moved }（实际移了几封）
export function folderMove(emailIds: number | number[], folderId: number, accountId: number) {
    const ids = Array.isArray(emailIds) ? emailIds : [emailIds]
    markLocalOp('move', ids)
    return http.post<{ moved: number }>('/folder/move', {emailIds: ids, folderId, accountId}).catch(e => {
        unmarkLocalOp('move', ids)
        throw e
    })
}
