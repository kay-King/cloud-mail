import type { Contact } from "@entity/contact";
import type { PageVo } from "@entity/vo/common";
import http from "@/axios/index";

export interface ContactListParams {
    keyword?: string;
    page?: number | string;
    size?: number | string;
}

export interface ContactForm {
    contactId?: number;
    name?: string;
    email?: string;
    remark?: string;
}

export function contactList(params: ContactListParams) {
    return http.get<PageVo<Contact>>('/contact/list', {params})
}

export function contactSuggest(keyword: string) {
    return http.get<Contact[]>('/contact/suggest', {params: {keyword}})
}

export function contactAdd(form: ContactForm) {
    return http.post<Contact>('/contact/add', form)
}

export function contactUpdate(form: ContactForm) {
    return http.put('/contact/update', form)
}

export function contactDelete(contactIds: number[]) {
    return http.delete('/contact/delete?contactIds=' + contactIds.join(','))
}
