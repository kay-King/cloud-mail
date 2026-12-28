import http from '@/axios/index.js';
import { markLocalOp, unmarkLocalOp } from '@/websocket/remote-op.js';

// 自定义文件夹（按邮箱账号分）
export function folderList(accountId) {
    return http.get('/folder/list', { params: { accountId } })
}

export function folderAdd(accountId, name) {
    return http.post('/folder/add', { accountId, name })
}

export function folderRename(folderId, name) {
    return http.put('/folder/rename', { folderId, name })
}

export function folderSort(folderId, direction) {
    return http.put('/folder/sort', { folderId, direction })
}

export function folderDelete(folderId) {
    return http.delete('/folder/delete', { params: { folderId } })
}

// 批量移动邮件：folderId=0 移回收件箱；成功后返回 { moved }（实际移了几封）
export function folderMove(emailIds, folderId, accountId) {
    const ids = Array.isArray(emailIds) ? emailIds : [emailIds]
    markLocalOp('move', ids)
    return http.post('/folder/move', { emailIds: ids, folderId, accountId }).catch(e => {
        unmarkLocalOp('move', ids)
        throw e
    })
}
