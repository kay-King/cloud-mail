import http from "@/axios/index";
import { markLocalOp, unmarkLocalOp } from "@/websocket/remote-op";
import type { EmailIdDto, StarListDto } from "@entity/dto/email";
import type { EmailListVo } from "@entity/vo/email";
import type { SearchParams } from "@/types/email";
export function starAdd(emailId: EmailIdDto["emailId"]) {
  markLocalOp("star", [emailId]);
  return http.post("/star/add", { emailId }).catch((e) => {
    unmarkLocalOp("star", [emailId]);
    throw e;
  });
}
export function starCancel(emailId: EmailIdDto["emailId"]) {
  markLocalOp("unstar", [emailId]);
  return http.delete("/star/cancel", { params: { emailId } }).catch((e) => {
    unmarkLocalOp("unstar", [emailId]);
    throw e;
  });
}
export function starList(
  emailId: StarListDto["emailId"],
  size: StarListDto["size"],
  searchParams: SearchParams = {},
) {
  const { type: searchType, text, startDate, endDate } = searchParams;
  return http.get<EmailListVo>("/star/list", {
    params: { emailId, size, searchType, text, startDate, endDate } satisfies StarListDto,
  });
}
