import type { UserInfoVo } from '@entity/vo/user'
import type { UserPasswordDto } from '@entity/dto/user'
import http from '@/axios/index';

export function loginUserInfo() {
    return http.get<UserInfoVo>('/my/loginUserInfo')
}

export function resetPassword(password: string) {
    return http.put('/my/resetPassword', {password} satisfies UserPasswordDto)
}

export function userDelete() {
    return http.delete('/my/delete')
}

// fork 独有：个人垃圾邮件黑名单（逗号分隔字符串存储）
export interface SpamBlocklist {
    blackFrom?: string;
    blackSubject?: string;
    blackContent?: string;
}

export function getSpamBlocklist() {
    return http.get<SpamBlocklist>('/my/spam-blocklist')
}

export function setSpamBlocklist(form: SpamBlocklist) {
    return http.put('/my/spam-blocklist', form)
}

// fork 独有：侧边栏配置与未读数
export interface SidebarConfig {
    hidden?: string[];
    order?: string[];
    showIfUnread?: string[];
}

export interface SidebarUnread {
    star?: number;
    spam?: number;
    inbox?: number;
}

export function getSidebarConfig() {
    return http.get<SidebarConfig>('/my/sidebar-config')
}

export function setSidebarConfig(config: SidebarConfig) {
    return http.put<SidebarConfig>('/my/sidebar-config', config)
}

export function getSidebarUnread() {
    return http.get<SidebarUnread>('/my/sidebar-unread')
}

