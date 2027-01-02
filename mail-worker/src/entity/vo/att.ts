import type { AttachmentDto } from '../dto/att';

// 正文图片和渠道附件转换结果。
export interface InlineHtmlVo {
	imageDataList: AttachmentDto[];
	html: string;
}

export interface BinaryAttachmentVo extends AttachmentDto {
	content: ArrayBuffer;
}

export type CloudflareAttachmentVo = {
	content: ArrayBuffer;
	filename: string;
	type: string;
} & (
	| { disposition: 'inline'; contentId: string }
	| { disposition: 'attachment'; contentId?: never }
);

// 全部附件列表行（att-service listAll/listAllAdmin 的查询列；管理端多 ownerEmail/hasOtherOwner）。
export interface AttListItemVo {
	attId: number;
	key: string;
	filename: string | null;
	mimeType: string | null;
	size: number | null;
	isStar: number;
	createTime: string;
	emailId: number;
	subject: string | null;
	sendEmail: string;
	senderName: string | null;
	emailType: number;
	ownerEmail?: string | null;
	hasOtherOwner?: number;
	// 前端本地状态：勾选
	checked?: boolean;
}
