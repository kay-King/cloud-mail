import type { SelectResultFields as InferRow } from 'drizzle-orm/query-builders/select.types';
import type { Att } from '../att';
import type { Email } from '../email';
import type { emailListRow, latestEmailRow } from '../row/email';

// 邮件列表项在查询结果上补充星标状态。
export interface EmailListItemVo extends InferRow<typeof emailListRow> {
	starId: number | null;
	isStar: number;
	// fork 列表额外列：归属账号、垃圾/回收站状态、附件/内嵌图标识（各 list 查询统一带）
	accountId: number;
	isSpam: number;
	trashTime: string | null;
	hasAttachment: number;
	hasInlineImage: number;
}

export interface EmailListVo<T = EmailListItemVo> {
	list: T[];
	total?: number;
	latestEmail?: InferRow<typeof latestEmailRow>;
}

export interface EmailDetailVo extends Email {
	attList: Att[];
}

export interface EmailPartialSendVo {
	emails: EmailDetailVo[];
	failedRecipients: string[];
	error: string;
}

export interface CloudflareSendVo {
	data: { id: string };
}

export type DeliveryVo = { emails: EmailDetailVo[] } | { error: { message: string } };
