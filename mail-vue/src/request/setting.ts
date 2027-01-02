import type { BackgroundDto, BlacklistDto } from '@entity/dto/setting'
import type { SettingVo, WebsiteConfigVo } from '@entity/vo/setting'
import type { SettingUpdate } from '@/types/setting'
import type { AxiosResponse } from 'axios'
import http from '@/axios/index';
import type { RawRequestConfig } from '@/axios/index';

export function settingSet(setting: SettingUpdate) {
    return http.put('/setting/set', setting)
}

// fork 独有：全局转发设置
export function settingSetGlobalForward(params: Record<string, unknown>) {
    return http.put<{ verifyStatus?: string }>('/setting/setGlobalForward', params)
}

export function settingQuery() {
    return http.get<SettingVo>('/setting/query')
}

// fork 独有：Mailjet 账号查询（域名认证状态）
export function mailjetAccount() {
    return http.get<Record<string, unknown>>('/setting/mailjetAccount', {noMsg: true})
}

export function websiteConfig() {
    return http.get<WebsiteConfigVo>('/setting/websiteConfig')
}

export function setBackground(background: string) {
    return http.put<BackgroundDto['background']>('/setting/setBackground',{background} satisfies BackgroundDto)
}

export function deleteBackground() {
    return http.delete('/setting/deleteBackground')
}

export function setBlackList(params: BlacklistDto) {
    return http.put<SettingVo>('/setting/setBlacklist', params)
}

// fork 独有：附件加密钥匙状态/轮换
export function attKeyStatus() {
    return http.get<Record<string, unknown>>('/att/status')
}

export function attRotateKey() {
    return http.post<Record<string, unknown>>('/att/rotate')
}

// fork 独有：备份状态/导出/恢复
export function backupStatus() {
    return http.get<Record<string, unknown>>('/backup/status', {noMsg: true})
}

export function backupExport() {
    return http.post<AxiosResponse<Blob>>('/backup/export', {}, {responseType: 'blob', raw: true, timeout: 120 * 1000} as RawRequestConfig)
}

export function backupRestore(formData: FormData) {
    return http.post<Record<string, unknown>>('/backup/restore', formData, {timeout: 120000})
}