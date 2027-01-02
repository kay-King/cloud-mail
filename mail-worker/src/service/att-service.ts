import { db, env } from '../hono/context';
import type { Att } from '../entity/att';
import type { AttachmentDto } from '../entity/dto/att';
import type { EmailIdDto } from '../entity/dto/email';
import type { InlineHtmlVo } from '../entity/vo/att';
import { att } from '../entity/att';
import { email } from '../entity/email';
import { account } from '../entity/account';
import { and, eq, isNull, inArray, desc, asc, like, or, sql, gte, lte, type SQL } from 'drizzle-orm';
import r2Service from './r2-service';
import attCrypto from './att-crypto';
import BizError from '../error/biz-error';
import constant from '../const/constant';
import fileUtils from '../utils/file-utils';
import { attConst } from '../const/entity-const';
import { imageTags, renderTags } from '../utils/html-tags';
import { v4 as uuidv4 } from 'uuid';
import domainUtils from '../utils/domain-uitls';
import settingService from "./setting-service";
import proxyService from './proxy-service';
import { ATT_CACHE_CONTROL, isDangerousAttType, isSafeInlineAtt } from '../utils/att-headers';
import { sleep } from '../utils/time-utils';

// 邮件附件。

// 全部附件页查询参数（fork）。
export interface AttListParams {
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

const attService = {

	// 计算附件存储键与大小。
	async prepareAttachments(attachments: AttachmentDto[]): Promise<void> {
		for (const attachment of attachments) {
			if (attachment.content == null) {
				throw new TypeError('Missing attachment content');
			}
			// key 只用内容哈希，不带扩展名，避免从对象名泄露文件类型（fork）
			attachment.key = constant.ATTACHMENT_PREFIX + await fileUtils.getBuffHash(typeof attachment.content === 'string' ? new TextEncoder().encode(attachment.content) : attachment.content);
			attachment.size = attachment.content instanceof ArrayBuffer ? attachment.content.byteLength : attachment.content.length;
			// 带 Content-ID 的是正文内嵌图，标成 EMBED（fork）
			if (attachment.contentId) attachment.type = attConst.type.EMBED;
		}
	},

	// 上传收件附件。
	async uploadAttachments(attachments: AttachmentDto[], emailId: number): Promise<void> {
		const maxAttempts = 3;
		for (const [index, attachment] of attachments.entries()) {
			if (!attachment.key || attachment.content == null) {
				throw new TypeError('Unprepared attachment');
			}
			const metadata: R2HTTPMetadata = {
				contentType: isDangerousAttType(attachment.mimeType)
					? 'application/octet-stream'
					: attachment.mimeType ?? 'application/octet-stream',
			}

			if (attachment.contentId && isSafeInlineAtt(attachment.mimeType)) {
				// 内嵌图且是安全栅格图才 inline；不把原始文件名写进对象元数据（fork）
				metadata.contentDisposition = `inline`
				metadata.cacheControl = ATT_CACHE_CONTROL
			} else {
				metadata.contentDisposition = `attachment`
			}

			for (let attempt = 1; attempt <= maxAttempts; attempt++) {
				try {
					await r2Service.putObj(attachment.key, attachment.content, metadata);
					break;
				} catch (error) {
					if (attempt === maxAttempts) {
						console.error({ operation: 'attachment.upload', emailId, index, attempt }, error);
						break;
					}
					await sleep(attempt * 1000);
				}
			}
		}
	},

	// 导入邮件等已有 emailId 的场景：上传对象 + 分批写附件行（fork 调用方保留）
	async addAtt(attachments: AttachmentDto[]): Promise<void> {
		await this.uploadAttachments(attachments, attachments[0]?.emailId ?? 0);
		const inserts = [];
		for (let i = 0; i < attachments.length; i += 6) {
			inserts.push(db().insert(att).values(attachments.slice(i, i + 6) as (typeof att.$inferInsert)[]));
		}
		if (inserts.length) await db().batch(inserts as [typeof inserts[number], ...typeof inserts[number][]]);
	},

	// 列出普通附件。
	list(params: EmailIdDto, userId: number): Promise<Att[]> {
		const { emailId } = params;

		return db().select().from(att).where(
			and(
				eq(att.emailId, emailId),
				eq(att.userId, userId),
				eq(att.type, attConst.type.ATT),
				isNull(att.contentId)
			)
		).all();
	},

	// 提取正文图片并换成 CID 引用。
	async toImageUrlHtml(content: string): Promise<InlineHtmlVo> {

		const { r2Domain } = await settingService.query();

		const images = imageTags(content);

		let imageDataList = [];

		for (const img of images) {

			//邮件正文base64图片转cid附件
			const src = img.attrs.get('src');
			if (src && src.startsWith('data:image')) {
				const file = fileUtils.base64ToFile(src);
				const buff = await file.arrayBuffer();
				const cid = uuidv4().replace(/-/g, '');
				// key 只用内容哈希，不带扩展名，避免从对象名泄露文件类型
				const key = constant.ATTACHMENT_PREFIX + await fileUtils.getBuffHash(buff);

				img.attrs.set('src', 'cid:' + cid);

				const attData: AttachmentDto = {};
				attData.key = key;
				attData.filename = file.name;
				attData.mimeType = file.type;
				attData.size = file.size;
				attData.buff = buff;
				attData.content = fileUtils.base64ToDataStr(src);
				attData.contentId = cid;

				imageDataList.push(attData);
			}

			// TinyMCE 可能把路径收成 ../attachments 或 /attachments
			const proxyUrl = proxyService.fromProxyPath(src);
			if (proxyUrl) {
				img.attrs.set('src', proxyUrl);
			}

			const attKey = this.fromAttSrc(src);
			const ossDomain = domainUtils.toOssDomain(r2Domain);
			const fromOss = ossDomain && src && src.startsWith(ossDomain);

			//邮件正文站内图片转cid附件
			if (fromOss || attKey) {

				const cid = uuidv4().replace(/-/g, '')
				img.attrs.set('src', 'cid:' + cid);

				const attData: AttachmentDto = {};

				if (fromOss) {
					attData.key = src.replace(ossDomain + '/','');
				}

				if (attKey) {
					attData.key = attKey;
				}

				attData.contentId = cid;
				attData.type = attConst.type.EMBED;
				imageDataList.push(attData);

			}

			const hasInlineWidth = img.attrs.has('width');
			const style = img.attrs.get('style') || '';
			const hasStyleWidth = /(^|\s)width\s*:\s*[^;]+/.test(style);

			if (!hasInlineWidth && !hasStyleWidth) {
				const newStyle = (style ? style.trim().replace(/;$/, '') + '; ' : '') + 'max-width: 100%;';
				img.attrs.set('style', newStyle);
			}
		}

		//查询已有内嵌url图片信息
		const keys = [...new Set(imageDataList.filter(item => !item.content).map(item => item.key).filter(key => key !== undefined))];
		const dbImageList  = await this.selectOneByKeys(keys);

		//设置给当前附件
		await Promise.all(imageDataList.map(async image => {
			if (image.content) {
				return;
			}

			const dbImage = dbImageList.find(dbImage => image.key === dbImage.key);
			if (!dbImage) {
				return;
			}

			image.size = dbImage.size;
			image.filename = dbImage.filename;
			image.mimeType = dbImage.mimeType;
			image.contentType = dbImage.mimeType ?? undefined;

			const obj = await r2Service.getObj(dbImage.key);
			if (!obj) {
				return;
			}

			image.content = obj instanceof ArrayBuffer ? obj : await obj.arrayBuffer();
		}))

		imageDataList = imageDataList.filter(image => image.content);

		return { imageDataList, html: renderTags(content, images) };
	},

	// 准备待发送的附件。
	async prepareSendAttachments(attachments: AttachmentDto[]): Promise<AttachmentDto[]> {
		const files = [];
		for (const { content, filename, type, contentType, mimeType } of attachments) {
			if (typeof content !== 'string') {
				throw new TypeError('Expected a base64 attachment');
			}
			// 单个附件上限 100MB（fork 后端兜底）：先按 base64 长度粗筛再解码
			if (content.length > attCrypto.MAX_ATT_BYTES * 4 / 3) {
				throw new BizError('单个附件不能超过 100MB', 400);
			}
			const buff = fileUtils.base64ToUint8Array(content);
			if (buff.length > attCrypto.MAX_ATT_BYTES) {
				throw new BizError('单个附件不能超过 100MB', 400);
			}
			// key 只用内容哈希，不带扩展名（fork）
			const key = constant.ATTACHMENT_PREFIX + await fileUtils.getBuffHash(buff);
			files.push({ key, filename, mimeType: contentType || mimeType || (typeof type === 'string' ? type : undefined), size: buff.length, type: attConst.type.ATT, buff });
		}
		return files;
	},

	// 上传发件图片与文件。
	async uploadSentAttachments(images: AttachmentDto[], files: AttachmentDto[]): Promise<void> {
		for (const attData of images) {
			if (!attData.buff || !attData.key) {
				continue;
			}
			// 正文内嵌图同样受 100MB 上限约束（与写信附件同一道后端校验）
			if ((attData.buff instanceof ArrayBuffer ? attData.buff.byteLength : attData.buff.length) > attCrypto.MAX_ATT_BYTES) {
				throw new BizError('单个附件不能超过 100MB', 400);
			}
			await r2Service.putObj(attData.key, attData.buff, {
				contentType: isDangerousAttType(attData.mimeType)
					? 'application/octet-stream'
					: attData.mimeType ?? 'application/octet-stream',
				cacheControl: ATT_CACHE_CONTROL,
				// 元数据不写原始文件名（fork）
				contentDisposition: isSafeInlineAtt(attData.mimeType) ? `inline` : `attachment`
			});
		}
		// 并行上传（fork），元数据不写原始文件名
		await Promise.all(files.map(file => r2Service.putObj(file.key!, file.buff!, {
			contentType: file.mimeType ?? undefined,
			contentDisposition: `attachment`
		})));

	},

	// 按用户批量清理附件。
	async removeByUserIds(userIds: number[]): Promise<void> {
		await this.removeAttByField('user_id', userIds);
	},

	// 按邮件批量清理附件。
	async removeByEmailIds(emailIds: number[]): Promise<void> {
		await this.removeAttByField('email_id', emailIds);
	},

	// 查询邮件的文件附件。
	selectByEmailIds(emailIds: number[]): Promise<Att[]> {
		return db().select().from(att).where(
			and(
				inArray(att.emailId, emailIds),
				eq(att.type, attConst.type.ATT)
			))
			.all();
	},

	// 含内嵌图的全量附件（站内投递复制给收件副本时用，selectByEmailIds 只返回真正附件）
	selectAllByEmailIds(emailIds: number[]): Promise<Att[]> {
		return db().select().from(att).where(
			inArray(att.emailId, emailIds)
		).all();
	},

	// 按关联字段清理附件记录与文件。
	async removeAttByField(fieldName: string, fieldValues: number[]): Promise<void> {

		const d1 = env().db;
		const sqlList: D1PreparedStatement[] = [];

		fieldValues.forEach(value => {

			sqlList.push(

				d1.prepare(
					`SELECT a.key, a.att_id
						FROM attachments a
							   JOIN (SELECT key
									 FROM attachments
									 GROUP BY key
									 HAVING COUNT (*) = 1) t
									ON a.key = t.key
						WHERE a.${fieldName} = ?;`
					).bind(value)
			)

			sqlList.push(d1.prepare(`DELETE FROM attachments WHERE ${fieldName} = ?`).bind(value))

		});

		const attListResult = await d1.batch<{ key: string }>(sqlList);

		const delKeyList = attListResult.flatMap(r => r.results ? r.results.map(row => row.key) : []);

		if (delKeyList.length > 0) {
			try {
				await this.batchDelete(delKeyList);
			} catch (e) {
				console.error('Failed to delete attachment files', e);
			}
		}

	},

	// 分批移除存储对象。
	async batchDelete(keys: string[]): Promise<void> {
		if (!keys.length) return;

		const BATCH_SIZE = 1000;

		for (let i = 0; i < keys.length; i += BATCH_SIZE) {
			const batch = keys.slice(i, i + BATCH_SIZE);
			await r2Service.delete(batch);
		}

	},

	// 清理邮箱附件。
	async removeByAccountId(accountId: number): Promise<void> {
		await this.removeAttByField("account_id", [accountId])
	},

	// 按存储键查询最近的附件。
	selectOneByKeys(keys: string[]): Att[] | Promise<Att[]> {
		if (!keys || keys.length === 0) {
			return []
		}
		return db().select().from(att).where(inArray(att.key, keys)).orderBy(desc(att.attId)).groupBy(att.key).all();
	},

	// 全部附件页：只列真正附件（type=ATT），内嵌图（EMBED）不算；已删邮件的附件不列
	async listAll(params: AttListParams, userId: number) {

		let { num, size, keyword, searchType, startDate, endDate, category, star } = params;

		size = Number(size);
		num = Number(num);
		if (isNaN(size) || size <= 0) size = 20;
		if (size > 100) size = 100;
		if (isNaN(num) || num <= 0) num = 1;
		const starOnly = Number(star) === 1;

		const conditions = [
			eq(att.userId, userId),
			eq(att.type, attConst.type.ATT),
			eq(email.isDel, 0),
		];

		if (keyword) {
			conditions.push(attSearchCondition(keyword, searchType));
		}

		if (startDate) conditions.push(gte(att.createTime, String(startDate)));
		if (endDate) conditions.push(lte(att.createTime, String(endDate)));

		if (starOnly) {
			conditions.push(eq(att.isStar, 1));
		}

		if (category && category !== 'all') {
			const catCond = categoryCondition(category);
			if (catCond) conditions.push(catCond);
		}

		const where = and(...conditions);

		const list = await db().select({
			attId: att.attId,
			key: att.key,
			filename: att.filename,
			mimeType: att.mimeType,
			size: att.size,
			isStar: att.isStar,
			createTime: att.createTime,
			emailId: email.emailId,
			subject: email.subject,
			sendEmail: email.sendEmail,
			senderName: email.name,
			emailType: email.type,
		}).from(att)
			.innerJoin(email, eq(att.emailId, email.emailId))
			.leftJoin(account, eq(att.accountId, account.accountId))
			.where(where)
			.orderBy(desc(att.createTime), desc(att.attId))
			.limit(size).offset((num - 1) * size).all();

		const totalRow = await db().select({ total: sql`COUNT(*)` })
			.from(att)
			.innerJoin(email, eq(att.emailId, email.emailId))
			.leftJoin(account, eq(att.accountId, account.accountId))
			.where(where).get();

		return { list, total: totalRow ? Number(totalRow.total) : 0 };
	},

	// 管理员全部附件：全站所有用户的附件，多一列所属邮箱。
	// 按实际存储去重：同一存储文件（相同 key）在收发双方各有一行，只显示一次，
	// 代表行取 attId 最大的一行（最新一次出现）；总数按不同 key 计数。
	// hasOtherOwner：同一文件是否还有别的用户的引用行（管理员删除时决定是否弹通知框）。
	// 注意：这个查询依赖 SQLite 的裸列规则——查询里只有一个 MAX() 聚合函数时，裸列
	// （filename、subject 等）取自 MAX(attId) 所在行的值，代表行才是正确的。
	// 不要在这里加第二个聚合函数（会破坏该规则），也不要换成子查询 join（改动大、收益小）。
	async listAllAdmin(params: AttListParams, userId: number) {

		let { num, size, keyword, searchType, startDate, endDate, category, accountId, sort } = params;

		size = Number(size);
		num = Number(num);
		if (isNaN(size) || size <= 0) size = 20;
		if (size > 100) size = 100;
		if (isNaN(num) || num <= 0) num = 1;

		const conditions = [
			eq(att.type, attConst.type.ATT),
			eq(email.isDel, 0),
		];

		// 管理区按用户→邮箱逐级下钻时只看选中邮箱的附件
		if (Number(accountId) > 0) {
			conditions.push(eq(att.accountId, Number(accountId)));
		}

		if (keyword) {
			conditions.push(attSearchCondition(keyword, searchType));
		}

		if (startDate) conditions.push(gte(att.createTime, String(startDate)));
		if (endDate) conditions.push(lte(att.createTime, String(endDate)));

		if (category && category !== 'all') {
			const catCond = categoryCondition(category);
			if (catCond) conditions.push(catCond);
		}

		const where = and(...conditions);

		const list = await db().select({
			attId: sql`MAX(${att.attId})`,
			key: att.key,
			filename: att.filename,
			mimeType: att.mimeType,
			size: att.size,
			isStar: att.isStar,
			createTime: att.createTime,
			emailId: email.emailId,
			subject: email.subject,
			sendEmail: email.sendEmail,
			senderName: email.name,
			emailType: email.type,
			ownerEmail: account.email,
			hasOtherOwner: sql`EXISTS(SELECT 1 FROM attachments AS a2 WHERE a2.key = ${att.key} AND a2.user_id <> ${userId})`,
		}).from(att)
			.innerJoin(email, eq(att.emailId, email.emailId))
			.leftJoin(account, eq(att.accountId, account.accountId))
			.where(where)
			.groupBy(att.key)
			.orderBy(sort === 'sizeDesc' ? desc(sql`MAX(${att.size})`) : sort === 'sizeAsc' ? asc(sql`MAX(${att.size})`) : desc(sql`MAX(${att.attId})`))
			.limit(size).offset((num - 1) * size).all();

		const totalRow = await db().select({ total: sql`COUNT(DISTINCT ${att.key})` })
			.from(att)
			.innerJoin(email, eq(att.emailId, email.emailId))
			.leftJoin(account, eq(att.accountId, account.accountId))
			.where(where).get();

		return { list, total: totalRow ? Number(totalRow.total) : 0 };
	},

// 单独删除附件：只删 ATT 行（内嵌图不删）；文件对象等最后一个引用删掉时才删
// deleteAllCopies（仅管理员在全部附件里用）：按存储文件删，同一 key 的全部引用行一起删
	async deleteByIds(attIds: number[], userId: number, isAdmin: boolean, deleteAllCopies = false, withEmail: boolean | number = false) {

		let ids = attIds.map(Number).filter(n => !isNaN(n));
		if (ids.length === 0) return { deleted: 0, rows: [] };

		if (isAdmin && deleteAllCopies) {
			const keyRows = await db().select({ key: att.key }).from(att)
				.where(inArray(att.attId, ids)).groupBy(att.key).all();
			const keys = keyRows.map(r => r.key);
			if (keys.length > 0) {
				const allRows = await db().select({ attId: att.attId }).from(att)
					.where(inArray(att.key, keys)).all();
				ids = allRows.map(r => r.attId);
			}
		}

		const conds = [inArray(att.attId, ids), eq(att.type, attConst.type.ATT)];
		if (!isAdmin) conds.push(eq(att.userId, userId));
		// 删前取行：供删除通知用（带所属邮件主题）
		const rows = await db().select({
			attId: att.attId,
			key: att.key,
			userId: att.userId,
			accountId: att.accountId,
			filename: att.filename,
			size: att.size,
			emailId: att.emailId,
			subject: email.subject,
		}).from(att)
			.innerJoin(email, eq(att.emailId, email.emailId))
			.where(and(...conds)).all();
		if (rows.length === 0) return { deleted: 0, rows: [] };

		const delIds = rows.map(r => r.attId);
		await db().delete(att).where(inArray(att.attId, delIds)).run();

		// 还有其他行引用同一文件时不删对象
		const keys = [...new Set(rows.map(r => r.key))];
		const remaining = await db().select({ key: att.key }).from(att)
			.where(inArray(att.key, keys)).groupBy(att.key).all();
		const remainingKeys = new Set(remaining.map(r => r.key));
		const orphanKeys = keys.filter(k => !remainingKeys.has(k));
		if (orphanKeys.length > 0) {
			try {
				await this.batchDelete(orphanKeys);
			} catch (e) {
				console.error('删除附件文件失败：', e);
			}
		}
		if (withEmail) {
			const emailIds = [...new Set(rows.map(r => r.emailId))];
			for (let i = 0; i < emailIds.length; i += 50) {
				const chunk = emailIds.slice(i, i + 50);
				if (withEmail === 2) {
					// 彻底删除：邮件行和它剩下的附件行一起删
					await db().delete(att).where(inArray(att.emailId, chunk)).run();
					await db().delete(email).where(inArray(email.emailId, chunk)).run();
				} else {
					await db().update(email).set({ isDel: 2, trashTime: sql`CURRENT_TIMESTAMP` })
						.where(inArray(email.emailId, chunk)).run();
				}
			}
		}
		return { deleted: delIds.length, rows };
	},

	// 批量收藏 / 取消收藏附件（按行收藏，同一文件在多封邮件里各算各的）
	async setStar(params: { attIds?: number | number[]; isStar?: number | string }, userId: number) {
		const { isStar } = params;
		let attIds: number[] = (Array.isArray(params.attIds) ? params.attIds : params.attIds ? [params.attIds] : []).map(Number).filter(n => !isNaN(n));
		if (attIds.length === 0) return;
		await db().update(att).set({ isStar: Number(isStar) === 1 ? 1 : 0 })
			.where(and(inArray(att.attId, attIds), eq(att.userId, userId))).run();
	},

	// attachments/、/attachments/、../attachments/ 都收成存储 key。
	fromAttSrc(src?: string): string | null {
		if (!src) {
			return null;
		}
		const marker = 'attachments/';
		const idx = String(src).indexOf(marker);
		if (idx === -1) {
			return null;
		}
		return String(src).slice(idx);
	}
};

// 附件分类：按文件扩展名划分
const CATEGORY_EXTS: Record<string, string[]> = {
	image: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg', 'ico', 'heic', 'heif', 'tif', 'tiff', 'avif'],
	// 手机端分类标签把图片与视频合并为一个「图片视频」tab
	media: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg', 'ico', 'heic', 'heif', 'tif', 'tiff', 'avif', 'mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v', '3gp'],
	doc: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'rtf', 'csv', 'pages', 'numbers', 'key', 'odt', 'ods', 'odp'],
	audio: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'oga', 'm4a', 'wma', 'opus'],
	video: ['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v', '3gp'],
	archive: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso'],
};

// 顶栏附件搜索：按字段子串匹配（instr 纯子串，不用 LIKE）
function attSearchCondition(keyword: string, searchType?: string): SQL {
	// 发件人同时匹配名字和发件地址，填邮箱地址也能搜到
	if (searchType === 'sender') {
		return or(
			sql`instr(lower(${email.name}), lower(${String(keyword)})) > 0`,
			sql`instr(lower(${email.sendEmail}), lower(${String(keyword)})) > 0`,
		)!;
	}
	const fields: Record<string, typeof att.filename | typeof email.sendEmail | typeof email.subject | typeof account.email> = {
		filename: att.filename,
		senderAddress: email.sendEmail,
		subject: email.subject,
		account: account.email,
	};
	const field = fields[searchType ?? ''] || att.filename;
	return sql`instr(lower(${field}), lower(${String(keyword)})) > 0`;
}

function categoryCondition(category: string) {
	if (category === 'other') {
		const all = Object.values(CATEGORY_EXTS).flat();
		return sql`NOT (${or(...all.map(e => sql`lower(${att.filename}) LIKE ${'%.' + e}`))})`;
	}
	const exts = CATEGORY_EXTS[category];
	if (!exts) return null;
	return or(...exts.map(e => sql`lower(${att.filename}) LIKE ${'%.' + e}`));
}

export default attService;
