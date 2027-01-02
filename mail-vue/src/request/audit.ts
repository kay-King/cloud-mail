import type { AuditLog } from "@entity/audit-log";
import type { PageVo } from "@entity/vo/common";
import http from "@/axios/index";

export interface AuditListParams {
    num?: number | string;
    size?: number | string;
    userEmail?: string;
    action?: string;
    startTime?: number | string;
    endTime?: number | string;
}

export function auditList(params: AuditListParams) {
    return http.get<PageVo<AuditLog>>('/audit/list', {params})
}

export function auditDelete(logIds: number[]) {
    return http.delete('/audit/delete?logIds=' + logIds.join(','))
}

export function auditClear() {
    return http.delete('/audit/clear')
}
