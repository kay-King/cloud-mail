import type { AllEmailListDto, AllEmailLatestDto, EmailBatchDeleteDto, EmailIdsDto } from '@entity/dto/email'
import type { AdminEmailRow } from '@entity/row/email'
import type { EmailListVo } from '@entity/vo/email'
import http from '@/axios/index';
import { markLocalOp, unmarkLocalOp } from '@/websocket/remote-op';

export function allEmailList(params: AllEmailListDto) {
    return http.get<EmailListVo<AdminEmailRow>>('/allEmail/list', {params: {...params}})
}

export interface AllEmailDeleteOptions {
    notify?: boolean;
    reason?: string;
    pair?: boolean;
}

export function allEmailDelete(emailIds: EmailIdsDto['emailIds'], opts: AllEmailDeleteOptions = {}) {
    markLocalOp('delete', emailIds)
    let url = '/allEmail/delete?emailIds=' + emailIds
    if (opts.notify) {
        url += '&notify=1&reason=' + encodeURIComponent(opts.reason || '')
    }
    if (opts.pair) {
        url += '&pair=1'
    }
    return http.delete(url).catch(e => {
        unmarkLocalOp('delete', emailIds)
        throw e
    })
}

export function allEmailBatchDelete(params: EmailBatchDeleteDto) {
    return http.delete('/allEmail/batchDelete', {params: params} )
}

export function allEmailLatest(emailId: AllEmailLatestDto['emailId']) {
    return http.get<AdminEmailRow[]>('/allEmail/latest', {params: {emailId}, noMsg: true, timeout: 35 * 1000})
}

// 管理区下钻：用户列表 / 某用户的邮箱列表（全部邮件、全部附件共用）
export interface AdminUserRow {
    userId: number;
    email: string;
    type: number;
    status: number;
    isDel: number;
    roleName: string | null;
    accountCount: number;
    emailCount: number;
    attCount: number;
    receiveCount: number;
    sendCount: number;
    unreadCount: number;
    lastEmailTime: string | null;
    attTotalSize: number;
    lastAttTime: string | null;
}

export interface AdminAccountRow {
    accountId: number;
    email: string;
    name: string;
    sort: number;
    isPrimary?: boolean;
    emailCount: number;
    unreadCount: number;
    attCount: number;
}

export function adminUsers() {
    return http.get<AdminUserRow[]>('/allEmail/users')
}

export function adminAccounts(userId: number) {
    return http.get<AdminAccountRow[]>('/allEmail/accounts', {params: {userId}})
}
