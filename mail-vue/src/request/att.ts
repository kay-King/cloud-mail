import type { AttListDto } from "@entity/dto/att";
import type { AttListItemVo } from "@entity/vo/att";
import type { PageVo } from "@entity/vo/common";
import http from "@/axios/index";

export function attList(params: AttListDto) {
    return http.get<PageVo<AttListItemVo>>('/att/list', {params})
}

export function attAllList(params: AttListDto) {
    return http.get<PageVo<AttListItemVo>>('/att/all', {params})
}

export function attStar(attIds: number[], isStar: number) {
    return http.put('/att/star', {attIds, isStar})
}

export interface AttDeleteOptions {
    allCopies?: boolean;
    withEmail?: boolean | number;
    notify?: boolean;
    reason?: string;
}

export function attDelete(attIds: number[], opts: AttDeleteOptions = {}) {
    let url = '/att/delete?attIds=' + attIds.join(',')
    if (opts.allCopies) {
        url += '&allCopies=1'
    }
    if (opts.withEmail) {
        url += '&withEmail=' + (opts.withEmail === 2 ? '2' : '1')
    }
    if (opts.notify) {
        url += '&notify=1&reason=' + encodeURIComponent(opts.reason || '')
    }
    return http.delete(url)
}
