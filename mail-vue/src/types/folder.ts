import type { Folder } from "@entity/folder";

// 文件夹列表行：服务端返回整行 + 未读数；_pending 是前端乐观新建的临时行标记
// （临时行没有 accountId/createTime，故这两项可选）。
export interface FolderRow extends Omit<Folder, "accountId" | "createTime"> {
  accountId?: number;
  createTime?: string;
  unread: number;
  _pending?: boolean;
}
