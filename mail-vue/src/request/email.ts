import type { AxiosProgressEvent, AxiosResponse } from "axios";
import type { input } from "zod";
import type { EmailIdDto, EmailIdsDto, emailListDto, emailLatestDto, EmailSendDto } from "@entity/dto/email";
import type { EmailListVo, EmailDetailVo, EmailPartialSendVo } from "@entity/vo/email";
import type { EmailPage, EmailRow, MailHeader, ReadFlag, SearchParams } from "@/types/email";
import http from "@/axios/index";
import type { RawRequestConfig } from "@/axios/index";
import { markLocalOp, unmarkLocalOp } from "@/websocket/remote-op";
import { folderMove } from "@/request/folder";
import { useAccountStore } from "@/store/account";

// fork 接口为主（/email/detail、位置参数 emailList、spam/physics-delete 等）；
// 上游改名前的函数名（emailMessage/trashDelete/emailMove/emailRead(ids, unread)）
// 保留兼容层，内部走 fork 接口，避免合并后的上游视图/组合式函数断链。

export function emailDetail(
  emailId: number,
  admin = false,
  signal?: AbortSignal,
  noMsg = false,
) {
  return http.get<EmailDetailVo>(admin ? "/allEmail/detail" : "/email/detail", {
    params: { emailId } satisfies EmailIdDto,
    signal,
    noMsg,
  });
}

// 上游名 emailMessage（/email/message）→ fork 的 emailDetail（/email/detail）
export const emailMessage = emailDetail;

export function emailPairs(emailId: number, admin = false) {
  return http.get<MailHeader[]>(admin ? "/allEmail/pairs" : "/email/pairs", {
    params: { emailId },
  });
}

// fork 位置参数签名；上游对象参数签名 emailList(params, searchParams) 同样兼容。
export function emailList(
  accountId: number,
  allReceive: number,
  emailId: number,
  timeSort: number,
  size: number,
  type: number,
  searchParams?: SearchParams,
  del?: number,
  spam?: number,
  folderId?: number,
):Promise<EmailPage>;
export function emailList(
  params: input<typeof emailListDto>,
  searchParams?: SearchParams,
):Promise<EmailPage>;
export function emailList(
  accountIdOrParams: number | input<typeof emailListDto>,
  allReceiveOrSearchParams: number | SearchParams = {},
  emailId?: number,
  timeSort?: number,
  size?: number,
  type?: number,
  searchParams: SearchParams = {},
  del = 0,
  spam = 0,
  folderId?: number,
) {
  if (typeof accountIdOrParams === "object") {
    const search = (allReceiveOrSearchParams as SearchParams) || {};
    const { type: searchType, text, startDate, endDate } = search;
    return http.get<EmailPage>("/email/list", {
      params: { ...accountIdOrParams, searchType, text, startDate, endDate },
    });
  }
  const { type: searchType, text, startDate, endDate } = searchParams;
  return http.get<EmailPage>("/email/list", {
    params: {
      accountId: accountIdOrParams,
      allReceive: allReceiveOrSearchParams,
      emailId,
      timeSort,
      size,
      type,
      searchType,
      text,
      startDate,
      endDate,
      del,
      spam,
      folderId,
    },
  });
}

export function emailDelete(emailIds: EmailIdsDto["emailIds"]) {
  markLocalOp("delete", emailIds);
  return http.delete("/email/delete?emailIds=" + emailIds).catch((e) => {
    unmarkLocalOp("delete", emailIds);
    throw e;
  });
}

// folderId 不传 → 回原文件夹；传了 → 恢复到指定文件夹（0=收件箱）
export function emailRestore(emailIds: EmailIdsDto["emailIds"], folderId?: number) {
  markLocalOp("restore", emailIds);
  const body: { emailIds: EmailIdsDto["emailIds"]; folderId?: number } = { emailIds };
  if (folderId !== undefined && folderId !== null) body.folderId = folderId;
  return http.put("/email/restore", body).catch((e) => {
    unmarkLocalOp("restore", emailIds);
    throw e;
  });
}

export function emailMarkSpam(emailIds: EmailIdsDto["emailIds"]) {
  markLocalOp("spam", emailIds);
  return http.put("/email/spam", { emailIds }).catch((e) => {
    unmarkLocalOp("spam", emailIds);
    throw e;
  });
}

export function emailUnmarkSpam(emailIds: EmailIdsDto["emailIds"]) {
  markLocalOp("unspam", emailIds);
  return http.put("/email/unspam", { emailIds }).catch((e) => {
    unmarkLocalOp("unspam", emailIds);
    throw e;
  });
}

export function emailClearSpam(accountId: number, allReceive: number) {
  return http.delete(
    "/email/clear-spam?accountId=" + accountId + "&allReceive=" + allReceive,
  );
}

export function emailPhysicsDelete(emailIds: EmailIdsDto["emailIds"]) {
  markLocalOp("delete", emailIds);
  return http.delete("/email/physics-delete?emailIds=" + emailIds).catch((e) => {
    unmarkLocalOp("delete", emailIds);
    throw e;
  });
}

// 上游名 trashDelete（/email/trashDelete）→ fork 的彻底删除 emailPhysicsDelete
export const trashDelete = emailPhysicsDelete;

export function emailLatest(
  emailId: number | undefined,
  accountId: number,
  allReceive?: number,
) {
  return http.get<EmailRow[]>("/email/latest", {
    params: { emailId, accountId, allReceive },
    noMsg: true,
    timeout: 35 * 1000,
  });
}

export function emailInfo(emailId: number) {
  return http.get<EmailDetailVo>("/email/info", { params: { emailId } });
}

// unread 标志位：0=未读、1=已读（EmailUnreadEnum）。fork 调用 emailRead(ids)/emailUnread(ids)，
// 上游调用 emailRead(ids, unread)；两种都兼容。
export function emailRead(emailIds: EmailIdsDto["emailIds"], unread?: ReadFlag) {
  if (unread === 0) return emailUnread(emailIds);
  markLocalOp("read", emailIds);
  return http.put("/email/read", { emailIds }).catch((e) => {
    unmarkLocalOp("read", emailIds);
    throw e;
  });
}

export function emailUnread(emailIds: EmailIdsDto["emailIds"]) {
  markLocalOp("unread", emailIds);
  return http.put("/email/unread", { emailIds }).catch((e) => {
    unmarkLocalOp("unread", emailIds);
    throw e;
  });
}

// 上游 emailMove(ids, folderId) 返回实际移动的 id 数组；fork 移动走 /folder/move（需 accountId，
// 返回 {moved} 数量）。这里用当前账号适配，moved 为 0 时返回空数组。
export async function emailMove(
  emailIds: EmailIdsDto["emailIds"],
  folderId: number,
): Promise<number[]> {
  const ids = Array.isArray(emailIds) ? emailIds : [emailIds];
  const accountId = useAccountStore().currentAccountId;
  const res = await folderMove(ids, folderId, accountId);
  return res?.moved ? ids : [];
}

export function emailSend(
  form: EmailSendDto,
  progress?: (event: AxiosProgressEvent) => void,
) {
  return http.post<EmailDetailVo[] | EmailPartialSendVo>("/email/send", form, {
    onUploadProgress: (e) => {
      progress?.(e);
    },
    noMsg: true,
    timeout: 120 * 1000,
  });
}

export function emailExport(emailIds: EmailIdsDto["emailIds"]) {
  return http.get<AxiosResponse<Blob>>("/email/export?emailIds=" + emailIds, {
    responseType: "blob",
    raw: true,
    noMsg: true,
    timeout: 120 * 1000,
  } as RawRequestConfig);
}

export function emailImport(accountId: number, files: File[]) {
  const form = new FormData();
  form.append("accountId", String(accountId));
  files.forEach((f) => form.append("files", f));
  return http.post<{ imported: number; skipped: number; failed: number }>("/email/import", form, {
    noMsg: true,
    timeout: 120 * 1000,
  });
}

// 把导出接口的 blob 响应存成文件（文件名取 Content-Disposition）
export function downloadExport(res: AxiosResponse<Blob>) {
  const disposition = res.headers["content-disposition"] || "";
  let filename = "mail-export.zip";
  const m = disposition.match(/filename\*=UTF-8''([^;]+)/);
  const m2 = disposition.match(/filename="?([^";]+)"?/);
  if (m) {
    try {
      filename = decodeURIComponent(m[1]);
    } catch {
      /* keep default */
    }
  } else if (m2) {
    filename = m2[1];
  }
  const url = URL.createObjectURL(new Blob([res.data]));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
