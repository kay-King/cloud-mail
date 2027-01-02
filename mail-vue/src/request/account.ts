import type { Account } from '@entity/account'
import type { AccountVo } from '@entity/vo/account'
import type { AccountAddDto, AccountIdDto, AccountNameDto, accountListDto } from '@entity/dto/account'
import type { input } from 'zod'
import http from '@/axios/index'

export function accountList(accountId: number, size: number, lastSort?: Account["sort"]) {
    return http.get<Account[]>('/account/list', {params: {accountId, size, lastSort} satisfies input<typeof accountListDto>});
}

export function accountAdd(email: string, token: string) {
    return http.post<AccountVo>('/account/add', {email, token} satisfies AccountAddDto)
}

export function accountSetName(accountId: number, name: string) {
    return http.put('/account/setName', {name, accountId} satisfies AccountNameDto)
}

// fork 独有：账号转发设置（目标支持逗号分隔多地址，规则按发件人/主题过滤）
export function accountSetForward(
    accountId: number,
    forwardEmail: string,
    forwardStatus: number,
    forwardRuleFrom: string,
    forwardRuleSubject: string,
    applyToAll: boolean
) {
    return http.put<{ verifyStatus?: string; appliedCount?: number }>('/account/setForward', {accountId, forwardEmail, forwardStatus, forwardRuleFrom, forwardRuleSubject, applyToAll})
}

export function accountDelete(accountId: number) {
    return http.delete('/account/delete', {params: {accountId} satisfies AccountIdDto})
}

export function accountSetAllReceive(accountId: number) {
    return http.put('/account/setAllReceive', {accountId} satisfies AccountIdDto)
}

export function accountSetAsTop(accountId: number) {
    return http.put('/account/setAsTop', {accountId} satisfies AccountIdDto)
}