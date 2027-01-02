import type { AttInto } from '../att';

// 上传附件可以携带二进制内容，也可引用已有的存储键。
export interface AttachmentDto extends Partial<Omit<AttInto, 'type' | 'related'>> {
	type?: string | number;
	related?: boolean | string;
	contentType?: string;
	content?: string | ArrayBuffer | Uint8Array;
	buff?: ArrayBuffer | Uint8Array;
}

// 全部附件列表查询参数（fork /att/list 与 /att/all 共用）。
export interface AttListDto {
	num?: number | string;
	size?: number | string;
	keyword?: string;
	searchType?: string;
	startDate?: string;
	endDate?: string;
	category?: string;
	star?: number | string;
	accountId?: number | string;
	sort?: string;
}
