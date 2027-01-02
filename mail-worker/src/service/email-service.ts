import { db, env, kv, waitUntil } from '../hono/context';
import type { SelectResultFields as InferRow } from 'drizzle-orm/query-builders/select.types';
import type { RunnableQuery } from 'drizzle-orm/runnable-query';
import type { UserCountRow } from '../entity/row/user';
import type { Att, AttInto } from '../entity/att';
import type { Email, EmailInto } from '../entity/email';
import type { Account } from '../entity/account';
import type { AttachmentDto } from '../entity/dto/att';
import type {
	MailSearchDto,
	EmailLatestDto,
	EmailListDto,
	AllEmailListDto,
	EmailBatchDeleteDto,
	AllEmailLatestDto,
	EmailIdsDto,
	EmailReadDto,
	EmailAccessDto,
	EmailSendDto,
	EmailStatusDto,
	CloudflareEmailDto,
	DeliveryDto,
	SentEmailDto,
	DeliveryContextDto
} from '../entity/dto/email';
import type { BinaryAttachmentVo, CloudflareAttachmentVo } from '../entity/vo/att';
import type {
	EmailListVo,
	EmailListItemVo,
	EmailDetailVo,
	EmailPartialSendVo,
	CloudflareSendVo,
	DeliveryVo
} from '../entity/vo/email';
import type { SQL } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import type { CreateEmailOptions, CreateEmailResponse, CreateBatchResponse, Attachment } from 'resend';
import email from '../entity/email';
import { emailListRow, allEmailListRow, latestEmailRow, type AdminEmailRow } from '../entity/row/email';
import { accountConst, attConst, emailConst, isDel, roleConst, settingConst, timeSortConst } from '../const/entity-const';
import { getTableColumns, isNull, and, desc, eq, gt, inArray, notInArray, lt, count, asc, sql, ne, or, like, lte, gte, sum, max } from 'drizzle-orm';
import { star } from '../entity/star';
import { folder } from '../entity/folder';
import settingService from './setting-service';
import accountService from './account-service';
import BizError from '../error/biz-error';
import emailUtils from '../utils/email-utils';
import fileUtils from '../utils/file-utils';
import { Resend } from 'resend';
import attService from './att-service';
import { imageTags, renderTags } from '../utils/html-tags';
import userService from './user-service';
import roleService from './role-service';
import user from '../entity/user';
import { role } from '../entity/role';
import starService from './star-service';
import dayjs from 'dayjs';
import kvConst from '../const/kv-const';
import { t } from '../i18n/i18n'
import domainUtils from '../utils/domain-uitls';
import account from "../entity/account";
import { att } from '../entity/att';
import telegramService from './telegram-service';
import webhookService from './webhook-service';
import forwardMime from '../utils/forward-mime';
// TODO: forward-rule 还是 fork 的 .js，转成 .ts 后删掉这行 ts-ignore
// @ts-ignore -- 尚无类型声明
import { matchesForwardRule } from '../utils/forward-rule';
import verifyUtils from '../utils/verify-utils';
import { notifyMailWs } from '../websocket/notify';
import proxyService from './proxy-service';

// 邮件查询、收发和清理。
// 合并说明：骨架与签名用上游 TypeScript 版（AsyncLocalStorage 上下文 db()/env()/kv()，
// 不再传 c）；fork 独有逻辑（多服务商发信、垃圾箱、全部邮件下钻/去重、转发失败提醒等）
// 按 fork 语义搬入，参数在上游 DTO 上做扩展（见下方 Fork* 类型）。

// LIKE 转义：用户输入里的 \ % _ 在 LIKE 里是通配符/转义符，不转义会扩大匹配
// （搜 100% 会匹配所有含 100 的主题）；配合各 LIKE 子句的 ESCAPE '\\' 使用
const escapeLike = (value: string): string => String(value).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');

const EMAIL_LIST_TEXT_LEN = 200;

// ---- fork 扩展类型（上游 DTO 未包含的字段；Zod 侧需同步放行，见合并汇报） ----

// 个人列表：del=1 回收站、spam=1 垃圾箱、type=-1 收发都查（回收站用）。
// 与上游 folder='trash' 语义并存，两种传法都认。
type ForkEmailListDto = Omit<EmailListDto, 'type'> & {
	type: number;
	del?: number;
	spam?: number;
};

// 列表行比上游多 fork 前端要用的列与回形针/图片标识。
interface ForkEmailListItem extends EmailListItemVo {
	accountId: number;
	isSpam: number;
	trashTime: string | null;
	hasAttachment: number;
	hasInlineImage: number;
}

// 管理端列表：accountId 下钻过滤、type 另有 'unread'。
type ForkAllEmailListDto = Omit<AllEmailListDto, 'type'> & {
	type: string;
	accountId?: number;
};

type ForkAdminEmailRow = AdminEmailRow & {
	accountId: number;
	isSpam: number;
	trashTime: string | null;
	hasAttachment: number;
	hasInlineImage: number;
	pairCount: number;
};

// 删前取行（删除通知用），batchDelete / selectByIds 共用。
interface DeletedEmailRow {
	emailId: number;
	userId: number;
	accountId: number;
	subject: string | null;
	sendEmail: string | null;
	name: string | null;
	type: number;
	createTime: string;
}

interface MailjetPair {
	apiKey: string;
	secretKey: string;
	accountEmail?: string;
}

type SendProviderName = 'cloudflare' | 'resend' | 'sendkit' | 'brevo' | 'mailjet';

// 发信上下文在上游 DeliveryContextDto 上扩展 fork 的三家服务商与跳过转发标记。
interface ForkDeliveryContext extends DeliveryContextDto {
	sendkitToken?: string;
	brevoToken?: string;
	mailjetConfig?: MailjetPair | null;
	skipForward?: boolean;
	allInternal?: boolean;
	useCloudflareEmail?: boolean;
}

// fork 的设置打包列读值 helper（setting-service 的 fork 版提供，签名去掉 c）。
// query() 返回的打包列已解析为对象；这里用接口声明这组依赖，避免在本文件重复解析逻辑。
interface ForkSetting {
	resendTokens: Record<string, string>;
	sendkitTokens?: Record<string, string>;
	brevoTokens?: Record<string, string>;
	r2Domain: string | null;
	send: number;
	domainList: string[];
	noRecipient: number;
	syncDelete: number;
	notifyEmail?: string;
	[key: string]: unknown;
}

interface ForkSettingService {
	query(): Promise<ForkSetting>;
	mailjetConfig(setting: unknown): { pairs: Record<string, MailjetPair> };
	sendProviderConfig(setting: unknown): { domainSendProvider: Record<string, string> };
	tgConfig(setting: unknown): { tgBotStatus: number; tgChatId: string };
	webhookConfig(setting: unknown): { webhookStatus: number; webhookUrl: string; webhookRetry: number; webhookSecret: string };
	globalForward(setting: unknown): { forwardEmail: string; forwardStatus: number; ruleEmail: string; ruleType: number; ruleMatch: string };
	notifyFlag(setting: unknown, key: string): number;
	autoCleanConfig(setting: unknown): { autoCleanDays: number | string; autoCleanExclude: string; trashCleanDays: number };
}

const forkSettingService = settingService as unknown as ForkSettingService;

// env 里 fork 额外用到的 Cloudflare 路由 Token（不在上游 WorkerEnv 类型里）。
type ForkEnv = ReturnType<typeof env> & {
	cf_routing_token?: string;
	cf_account_id?: string;
};

const forkEnv = (): ForkEnv => env() as ForkEnv;

// 列表回形针/图片标识子查询（个人列表与全部邮件共用）：只算真正附件/内嵌图。
const hasAttachmentSql = () => sql<number>`EXISTS (SELECT 1 FROM ${att} WHERE ${att.emailId} = ${email.emailId} AND ${att.type} = ${attConst.type.ATT})`.as('hasAttachment');
const hasInlineImageSql = () => sql<number>`EXISTS (SELECT 1 FROM ${att} WHERE ${att.emailId} = ${email.emailId} AND ${att.type} = ${attConst.type.EMBED})`.as('hasInlineImage');
// 同一批发送的副本数（发件份 + 收件份）：>1 时列表显示副本标志。
// 配对 key：发件人 + 主题 + 创建时间（秒）+ 收件人名单 + message_id。
const pairCountSql = () => sql<number>`(SELECT COUNT(*) FROM ${email} AS p
	WHERE p.send_email = ${email.sendEmail}
	AND p.subject = ${email.subject}
	AND p.create_time = ${email.createTime}
	AND p.recipient = ${email.recipient}
	AND p.message_id = ${email.messageId})`.as('pairCount');

const emailService = {

	// 生成列表摘要。
	toListText(item: Pick<EmailInto, 'text' | 'content'>): string {
		const raw = emailUtils.htmlToListText(item.content) || emailUtils.formatText(item.text);
		return raw.replace(/\s+/g, ' ').trim().slice(0, EMAIL_LIST_TEXT_LEN);
	},

	// 查询个人邮件和首屏统计。
	// 视图语义（fork + 上游并存）：回收站认 del=1 或 folder='trash'（收发都查、不滤垃圾/文件夹）；
	// 垃圾箱 spam=1；文件夹 folderId>0；其余为收件箱/已发送（folderId=0、按 type 与账号过滤）。
	// 非回收站视图默认排除垃圾。翻页（带游标）只查列表，第一页同批查总数与最新邮件。
	async list(params: ForkEmailListDto, userId: number): Promise<EmailListVo<ForkEmailListItem>> {

		const {
			emailId,
			type,
			accountId,
			size,
			timeSort,
			text,
			searchType,
			startDate,
			endDate,
		} = params;
		let { allReceive } = params;

		const trash = params.folder === 'trash' || Number(params.del) === 1;
		const spam = Number(params.spam) === 1;
		// folderId：文件夹视图传具体 id；没传时收件箱语义默认 0（只看没进文件夹的），
		// 回收站与垃圾箱不按文件夹过滤
		const folderId = trash || spam ? undefined : (params.folderId ?? 0);

		if (allReceive === undefined && accountId > 0) {
			const accountRow = await accountService.selectById(accountId);
			if (!accountRow) {
				throw new BizError(t('noUserAccount'));
			}
			allReceive = accountRow.allReceive ? accountConst.allReceive.OPEN : accountConst.allReceive.CLOSE;
		}

		const filterParams = {
			userId, accountId, type,
			allReceive: allReceive ?? accountConst.allReceive.CLOSE,
			trash, spam, folderId, text, searchType, startDate, endDate
		};
		const filters = this.emailListFilters(filterParams);

		// 回收站带 createTime 时按创建时间倒序翻页（上游），同一秒创建的邮件用 ID 区分；
		// 其余情况（含 fork 回收站）按 emailId 游标翻页。
		let cursor: SQL | undefined;
		if (trash && emailId && params.createTime) {
			cursor = sql`(${email.createTime}, ${email.emailId}) < (${params.createTime}, ${emailId})`;
		} else if (emailId) {
			cursor = timeSort === timeSortConst.ASC ? gt(email.emailId, emailId) : lt(email.emailId, emailId);
		}

		// 回收站按当前页的邮件逐条查星标，避免关联星标表改变创建时间索引的扫描顺序。
		const starFilter = and(eq(star.emailId, email.emailId), eq(star.userId, userId));
		const starId = trash
			? sql<number>`(select ${star.starId} from ${star} where ${starFilter} limit 1)`
			: star.starId;
		const query = db()
			.select({
				...emailListRow,
				accountId: email.accountId,
				isSpam: email.isSpam,
				trashTime: email.trashTime,
				starId,
				// 列表回形针标识：只算真正附件（type=ATT），正文内嵌图不算
				hasAttachment: hasAttachmentSql(),
				// 列表图片标识：正文有内嵌图（type=EMBED）时显示。不再 OR 正文 LIKE '%attachments/%'
				// 补历史漏记——那要逐行读 content 大字段，正是上游 6df07b0 要省掉的开销
				hasInlineImage: hasInlineImageSql()
			})
			.from(email)
			.innerJoin(account, eq(account.accountId, email.accountId))
			.where(and(...filters, cursor));

		if (trash && params.createTime) {
			query.orderBy(desc(email.createTime), desc(email.emailId));
		} else {
			query.leftJoin(star, starFilter);
			query.orderBy(timeSort === timeSortConst.ASC ? asc(email.emailId) : desc(email.emailId));
		}

		const listQuery = query.limit(size);
		if (cursor) {
			const rows = await listQuery.all();
			await this.fillMissingSummaries(rows);
			return { list: rows.map(item => ({ ...item, isStar: item.starId != null ? emailConst.isStar.YES : emailConst.isStar.NO })) };
		}

		// 第一页把列表/总数/最新邮件同批查询。计数口径与列表同过滤（不带游标）。
		const totalQuery = db().select({ total: count() }).from(email)
			.innerJoin(account, eq(account.accountId, email.accountId))
			.where(and(...filters));

		const latestEmailQuery = db().select(latestEmailRow).from(email).where(and(
			eq(email.userId, userId),
			eq(email.type, type),
			eq(email.isDel, isDel.NORMAL),
			folderId !== undefined ? eq(email.folderId, folderId) : undefined,
			allReceive === accountConst.allReceive.OPEN ? undefined : eq(email.accountId, accountId)
		)).orderBy(desc(email.emailId)).limit(1);

		const [rows, [totalRow], [latestEmail]] = await db().batch([listQuery, totalQuery, latestEmailQuery]);
		await this.fillMissingSummaries(rows);

		return {
			list: rows.map(item => ({
				...item,
				isStar: item.starId != null ? emailConst.isStar.YES : emailConst.isStar.NO
			})),
			total: totalRow.total,
			latestEmail: latestEmail ?? { emailId: 0, accountId, userId }
		};
	},

	// 个人详情限制邮件归属和可见状态，管理端由 all-email:query 权限独立授权。
	// 回收站 is_del=2（emailConst.TRASH），详情要能打开回收站邮件，故 NORMAL/TRASH 都放行；墓碑 1 不放行。
	// 详情带副本数 pairCount：个人列表不查，详情页靠这个显示「共N份」。
	async message(emailId: number, access: EmailAccessDto): Promise<EmailDetailVo & { pairCount: number }> {

		if (!Number.isSafeInteger(emailId) || emailId <= 0) {
			throw new BizError(t('mailNotFound'), 404);
		}

		const match = eq(email.emailId, emailId);
		let item: Email | undefined;

		if (access.admin) {
			item = await db().select().from(email).where(match).get();
		} else {
			const { userId } = access;
			item = await db().select(getTableColumns(email)).from(email)
				.innerJoin(account, eq(account.accountId, email.accountId))
				.where(and(match, eq(email.userId, userId), eq(account.userId, userId),
					eq(account.isDel, isDel.NORMAL), inArray(email.isDel, [isDel.NORMAL, emailConst.TRASH])))
				.get();
		}

		if (!item) {
			throw new BizError(t('mailNotFound'), 404);
		}

		const pairRow = await db().select({ n: count() }).from(email).where(and(
			sql`${email.sendEmail} IS ${item.sendEmail}`,
			sql`${email.subject} IS ${item.subject}`,
			eq(email.createTime, item.createTime),
			sql`${email.recipient} IS ${item.recipient}`,
			sql`${email.messageId} IS ${item.messageId}`
		)).get();

		return {
			...item,
			attList: await attService.selectByEmailIds([emailId]),
			pairCount: pairRow?.n || 1
		};
	},

	// fork 旧名别名：详情接口在 fork 里叫 detail，行为与 message 一致。
	async detail(emailId: number, access: EmailAccessDto): Promise<EmailDetailVo & { pairCount: number }> {
		return this.message(emailId, access);
	},

	// 取单封邮件的完整内容（含附件列表），供全部附件页点主题跳详情用
	async info(params: { emailId: number }, userId: number): Promise<Email & { starId: number | null; isStar: number; attList: Att[] }> {
		const emailId = Number(params.emailId);
		if (!emailId) {
			throw new BizError('邮件不存在', 404);
		}
		const row = await db().select({
			...getTableColumns(email),
			starId: star.starId,
		}).from(email)
			.leftJoin(
				star,
				and(
					eq(star.emailId, email.emailId),
					eq(star.userId, userId)
				)
			)
			.where(and(
				eq(email.emailId, emailId),
				eq(email.userId, userId),
				// 已删的邮件不从这里读正文（附件页只列未删邮件的附件；已删的走回收站恢复）
				eq(email.isDel, isDel.NORMAL)
			)).get();

		if (!row) {
			throw new BizError('邮件不存在', 404);
		}

		return {
			...row,
			isStar: row.starId != null ? 1 : 0,
			attList: await attService.selectByEmailIds([emailId])
		};
	},

	// 同一批发送的全部副本（发件份 + 各收件份）：与 pairCount 同一口径。
	// 管理端看全部；个人端只看自己账号下的副本。
	async pairs(emailId: number, access: EmailAccessDto) {
		if (!Number.isSafeInteger(emailId) || emailId <= 0) throw new BizError(t('mailNotFound'), 404);
		const base = await db().select().from(email).where(eq(email.emailId, emailId)).get();
		if (!base || (!access.admin && base.userId !== access.userId)) throw new BizError(t('mailNotFound'), 404);
		const rows = await db().select({
			emailId: email.emailId, accountId: email.accountId, userId: email.userId,
			accountEmail: account.email, type: email.type, isDel: email.isDel,
			isSpam: email.isSpam, unread: email.unread, subject: email.subject,
			sendEmail: email.sendEmail, toEmail: email.toEmail, name: email.name,
			recipient: email.recipient, createTime: email.createTime, folderId: email.folderId
		}).from(email)
			.leftJoin(account, eq(account.accountId, email.accountId))
			.where(and(
				sql`${email.sendEmail} IS ${base.sendEmail}`,
				sql`${email.subject} IS ${base.subject}`,
				eq(email.createTime, base.createTime),
				sql`${email.recipient} IS ${base.recipient}`,
				sql`${email.messageId} IS ${base.messageId}`,
				access.admin ? undefined : eq(email.userId, access.userId)
			))
			.orderBy(email.type, email.emailId)
			.all();
		return rows;
	},

	// 时间范围先通过窄索引筛出 ID，避免逐行读取大字段之后的 create_time。
	createTimeCondition({ startDate, endDate, userId }: MailSearchDto & { userId?: number }): SQL | null {
		if (!startDate && !endDate) return null;
		const parts = [];
		if (userId) parts.push(sql`e.user_id = ${userId}`);
		if (startDate) parts.push(sql`e.create_time >= ${startDate}`);
		if (endDate) parts.push(sql`e.create_time <= ${endDate}`);
		return sql`${email.emailId} IN (SELECT e.email_id FROM email AS e WHERE ${sql.join(parts, sql` AND `)})`;
	},

	// 两个地址分别扫描各自的索引；UNION 去重，避免同时命中时重复计数。
	// 显式指定索引，避免 D1 为 UNION 合并排序而改用表扫描。
	// fork 另加 recipient 名单匹配（收件人 JSON 里含该地址也算），LIKE 统一转义。
	emailAddressCondition(pattern: string): SQL {
		return sql`${email.emailId} IN (
			SELECT e.email_id FROM email AS e INDEXED BY idx_email_to_email_nocase WHERE e.to_email COLLATE NOCASE LIKE ${pattern} ESCAPE '\\'
			UNION
			SELECT e.email_id FROM email AS e INDEXED BY idx_email_send_email_nocase WHERE e.send_email COLLATE NOCASE LIKE ${pattern} ESCAPE '\\'
			UNION
			SELECT e.email_id FROM email AS e WHERE e.recipient COLLATE NOCASE LIKE ${'%"address":"' + pattern} ESCAPE '\\'
		)`;
	},

	// 构建邮箱与文件夹筛选条件。
	// trash：回收站（收发都查、不过滤垃圾与文件夹）；spam：垃圾箱；
	// folderId>0：文件夹视图（显式匹配部分索引条件）；folderId=0：收发件箱。
	// type=-1 表示收发都查。账号过滤：传了 accountId 且未开 allReceive 时才限本账号
	// （上游文件夹/回收站视图不传 accountId，fork 各视图都传，两边都兼容）。
	emailListFilters({
		userId,
		accountId,
		type,
		allReceive,
		trash,
		spam = false,
		folderId,
		text,
		searchType,
		startDate,
		endDate,
	}: MailSearchDto & { userId: number; accountId: number; type: number; allReceive: number; trash: boolean; spam?: boolean; folderId?: number }): SQL[] {
		const conditions: (SQL | undefined)[] = [
			eq(email.userId, userId),
			eq(email.isDel, trash ? emailConst.TRASH : isDel.NORMAL),
			// 回收站不过滤垃圾（已删的垃圾也要在回收站里看得到）；其余视图按 spam 查垃圾或排除垃圾
			trash ? undefined : eq(email.isSpam, spam ? 1 : 0),
			eq(account.isDel, isDel.NORMAL),
		];
		if (trash) {
			if (accountId > 0 && allReceive !== accountConst.allReceive.OPEN) {
				conditions.push(eq(email.accountId, accountId));
			}
		} else {
			if (folderId) {
				conditions.push(eq(email.folderId, folderId), sql`${email.folderId} > 0`);
			} else if (folderId === 0) {
				conditions.push(eq(email.folderId, 0));
			}
			if (type !== -1) {
				conditions.push(eq(email.type, type));
			}
			if (accountId > 0 && allReceive !== accountConst.allReceive.OPEN) {
				conditions.push(eq(email.accountId, accountId));
			}
		}

		return conditions.filter((condition): condition is SQL => condition !== undefined)
			.concat(this.mailSearchFilters({ text, searchType, startDate, endDate }, userId));
	},

	// 构建搜索条件。列表搜索过滤（文本 + 日期），星标列表复用。
	// fork：LIKE 统一转义；另有 correspondent（往来邮件）搜索类型。
	mailSearchFilters({ text, searchType, startDate, endDate }: MailSearchDto, userId?: number): SQL[] {
		const conditions: (SQL | undefined)[] = [];
		if (text?.trim() && searchType) {
			const searchText = `%${escapeLike(text.trim())}%`;

			if (searchType === 'subject') {
				conditions.push(sql`${email.subject} COLLATE NOCASE LIKE ${searchText} ESCAPE '\\'`);
			}

			if (searchType === 'content') {
				conditions.push(
					or(
						sql`${email.text} COLLATE NOCASE LIKE ${searchText} ESCAPE '\\'`,
						sql`${email.content} COLLATE NOCASE LIKE ${searchText} ESCAPE '\\'`,
					)
				);
			}

			if (searchType === 'sender') {
				conditions.push(sql`${email.name} COLLATE NOCASE LIKE ${searchText} ESCAPE '\\'`);
			}

			if (searchType === 'senderAddress') {
				conditions.push(sql`${email.sendEmail} COLLATE NOCASE LIKE ${searchText} ESCAPE '\\'`);
			}

			if (searchType === 'recipientAddress') {
				conditions.push(sql`${email.toEmail} COLLATE NOCASE LIKE ${searchText} ESCAPE '\\'`);
			}

			// 往来邮件：对方发来的（发件地址是对方）或我发给对方的（收件地址是对方）
			if (searchType === 'correspondent') {
				conditions.push(or(
					sql`${email.sendEmail} COLLATE NOCASE LIKE ${searchText} ESCAPE '\\'`,
					sql`${email.toEmail} COLLATE NOCASE LIKE ${searchText} ESCAPE '\\'`,
				));
			}
		}

		const timeCond = this.createTimeCondition({ startDate, endDate, userId });
		if (timeCond) conditions.push(timeCond);

		return conditions.filter((condition): condition is SQL => condition !== undefined);
	},

	// 发件份去重条件：发件份有对应收件份时排除发件份（配对 key 见 allEmailListFilters 注释）
	sendPairDedupCondition(): SQL {
		return sql`NOT (
			${email.type} = ${emailConst.type.SEND}
			AND EXISTS (
				SELECT 1 FROM ${email} AS r
				WHERE r.type = ${emailConst.type.RECEIVE}
				AND r.send_email = ${email.sendEmail}
				AND r.subject = ${email.subject}
				AND r.create_time = ${email.createTime}
				AND r.recipient = ${email.recipient}
			)
		)`;
	},

	// 构建管理端查询条件。
	// fork 口径：全部邮件不含垃圾；accountId 下钻过滤；delete 指回收站（is_del=2，
	// 上游原指墓碑 is_del=1）；另有 unread 类型；全部/回收站等视图发件份去重；
	// LIKE 统一转义；correspondent 往来搜索。withCursor=false 时不带翻页游标（计数用）。
	allEmailListFilters({ emailId, name, subject, accountEmail, userEmail, accountId, type, timeSort, withCursor = true, text, searchType, startDate, endDate }: ForkAllEmailListDto & { withCursor?: boolean }): SQL[] {
		const conditions: (SQL | undefined)[] = [
			// 全部邮件不含垃圾（跟 Gmail 的全部邮件一样，垃圾只在垃圾箱里看）
			eq(email.isSpam, 0)
		];

		// 管理区按用户→邮箱逐级下钻时只看选中邮箱的邮件
		if (Number(accountId) > 0) {
			conditions.push(eq(email.accountId, Number(accountId)));
		}

		if (type === 'send') {
			conditions.push(eq(email.type, emailConst.type.SEND));
		}

		if (type === 'receive') {
			conditions.push(eq(email.type, emailConst.type.RECEIVE));
		}

		if (type === 'delete') {
			conditions.push(eq(email.isDel, emailConst.TRASH));
		}

		if (type === 'unread') {
			conditions.push(eq(email.type, emailConst.type.RECEIVE), eq(email.unread, emailConst.unread.UNREAD), eq(email.isDel, isDel.NORMAL));
		}

		if (type === 'noone') {
			conditions.push(eq(email.status, emailConst.status.NOONE));
		}

		// 全部/回收站视图去重：发件份有对应收件份时只留收件份
		// 配对 key：发件人 + 主题 + 创建时间（秒）+ 收件人名单
		// 已知边界：create_time 是秒级精度，同一秒内同发件人同主题同收件人发两次会误判为一对
		// （极少见，且只影响去重显示，不丢数据）。relation 列已被 References 线程占用，不能复用做配对；
		// 真修需新增配对列 + 改发信路径，侵入性不合算，先记在这里。
		if (type !== 'send' && type !== 'receive') {
			conditions.push(this.sendPairDedupCondition());
		}

		if (userEmail) {
			conditions.push(sql`${user.email} COLLATE NOCASE LIKE ${escapeLike(userEmail) + '%'} ESCAPE '\\'`);
		}

		if (accountEmail) {
			conditions.push(this.emailAddressCondition(escapeLike(accountEmail) + '%'));
		}

		if (name) {
			conditions.push(sql`${email.name} COLLATE NOCASE LIKE ${escapeLike(name) + '%'} ESCAPE '\\'`);
		}

		if (subject) {
			conditions.push(sql`${email.subject} COLLATE NOCASE LIKE ${escapeLike(subject) + '%'} ESCAPE '\\'`);
		}

		if (text?.trim() && searchType) {
			const searchText = `%${escapeLike(text.trim())}%`;

			if (searchType === 'subject') {
				conditions.push(sql`${email.subject} COLLATE NOCASE LIKE ${searchText} ESCAPE '\\'`);
			}

			if (searchType === 'sender') {
				conditions.push(sql`${email.name} COLLATE NOCASE LIKE ${searchText} ESCAPE '\\'`);
			}

			if (searchType === 'senderAddress') {
				conditions.push(sql`${email.sendEmail} COLLATE NOCASE LIKE ${searchText} ESCAPE '\\'`);
			}

			// 往来邮件：对方发来的或我发给对方的（发件人卡片「查看往来邮件」用）
			if (searchType === 'correspondent') {
				conditions.push(or(
					sql`${email.sendEmail} COLLATE NOCASE LIKE ${searchText} ESCAPE '\\'`,
					sql`${email.toEmail} COLLATE NOCASE LIKE ${searchText} ESCAPE '\\'`,
				));
			}

			if (searchType === 'user') {
				conditions.push(sql`${user.email} COLLATE NOCASE LIKE ${searchText} ESCAPE '\\'`);
			}

			if (searchType === 'account') {
				conditions.push(this.emailAddressCondition(searchText));
			}
		}

		const timeCond = this.createTimeCondition({ startDate, endDate });
		if (timeCond) conditions.push(timeCond);

		if (withCursor && emailId) {
			conditions.push(timeSort === timeSortConst.ASC ? gt(email.emailId, emailId) : lt(email.emailId, emailId));
		}

		return conditions.filter((condition): condition is SQL => condition !== undefined);
	},

	// 首次删除仅将正常邮件移入回收站（0 → 2）。重复删除不会重置移入时间。
	async delete({ emailIds }: EmailIdsDto, userId: number): Promise<void> {
		await db().update(email).set({ isDel: emailConst.TRASH, trashTime: sql`CURRENT_TIMESTAMP` })
			.where(this.userMailFilter(userId, emailIds, isDel.NORMAL)).run();
	},

	// 回收站恢复：只恢复自己的、真在回收站里的邮件（QQ 式）。
	// folderId 不传 → 回原文件夹（原文件夹已删 → 回收件箱）；传了 → 恢复到指定文件夹（0=收件箱）。
	// 发件份（type≠0）没有文件夹概念，恢复时 folder_id 始终置 0（回已发送）。
	async restore(params: EmailIdsDto & { folderId?: number | null }, userId: number): Promise<void> {
		const { emailIds, folderId } = params;
		const emailIdList = emailIds.map(Number).filter(Number.isFinite);
		if (!emailIdList.length) {
			return;
		}
		const mails = await db().select({
			emailId: email.emailId, accountId: email.accountId, type: email.type, folderId: email.folderId,
		}).from(email).where(and(
			eq(email.userId, userId),
			// 只恢复真在回收站里的邮件（上游 ee8bc4b 的状态过滤）：正常邮件被误调恢复
			// 不该被改 folder_id 挪出原文件夹
			eq(email.isDel, emailConst.TRASH),
			inArray(email.emailId, emailIdList),
		)).all();
		if (!mails.length) {
			return;
		}
		// 指定恢复目标时：目标文件夹必须存在且属于当前用户
		let wantFolderId = (folderId === undefined || folderId === null) ? null : Number(folderId);
		if (wantFolderId !== null && Number.isNaN(wantFolderId)) {
			wantFolderId = null;
		}
		let targetFolder: { folderId: number; accountId: number } | undefined;
		if (wantFolderId !== null && wantFolderId !== 0) {
			targetFolder = await db().select().from(folder).where(eq(folder.folderId, wantFolderId)).get();
			if (!targetFolder) {
				throw new BizError('文件夹不存在', 404);
			}
			const accountRow = await accountService.selectById(targetFolder.accountId);
			if (!accountRow || accountRow.userId !== userId) {
				throw new BizError('文件夹不存在', 404);
			}
		}
		// 一键恢复时，原文件夹还在才回得去：批量查这批邮件涉及的原文件夹是否还存在（且同属一个账号）
		let existingOrigins = new Set<string>();
		if (wantFolderId === null) {
			const originIds = [...new Set(mails.map(m => m.folderId).filter(id => id))];
			if (originIds.length) {
				const rows = await db().select({ folderId: folder.folderId, accountId: folder.accountId }).from(folder)
					.where(inArray(folder.folderId, originIds)).all();
				existingOrigins = new Set(rows.map(r => r.folderId + ':' + r.accountId));
			}
		}
		// 按目标分组更新（D1 单语句绑定参数上限 100，批量恢复的 id 数有限，分组更新不超限）
		const groups = new Map<number, number[]>();
		for (const mail of mails) {
			let target = 0;
			if (mail.type === 0) {
				if (wantFolderId !== null) {
					target = (wantFolderId === 0 || mail.accountId === targetFolder?.accountId) ? wantFolderId : 0;
				} else if (mail.folderId && existingOrigins.has(mail.folderId + ':' + mail.accountId)) {
					target = mail.folderId;
				}
			}
			if (!groups.has(target)) groups.set(target, []);
			groups.get(target)!.push(mail.emailId);
		}
		for (const [target, ids] of groups) {
			await db().update(email).set({ isDel: isDel.NORMAL, folderId: target, trashTime: null }).where(
				and(eq(email.isDel, emailConst.TRASH), inArray(email.emailId, ids))
			).run();
		}
	},

	// 从回收站删除时才应用同步删除设置。关闭时标记为逻辑删除（2 → 1），开启时物理删除。
	async trashDelete({ emailIds }: EmailIdsDto, userId: number): Promise<void> {
		const { syncDelete } = await settingService.query();
		const filter = this.userMailFilter(userId, emailIds, emailConst.TRASH);
		await this.deleteFromTrash(filter, syncDelete);
	},

	// 按条件清空回收站。
	async deleteFromTrash(filter: SQL, syncDelete: number): Promise<number> {
		// 原子地移出回收站，只处理本次成功更新的邮件，避免误删并发恢复的邮件。
		const deleted = await db().update(email)
			.set({ isDel: isDel.DELETE, trashTime: null })
			.where(filter)
			.returning({ emailId: email.emailId }).all();

		if (syncDelete === settingConst.syncDelete.OPEN && deleted.length) {
			await this.physicsDelete({ emailIds: deleted.map(row => row.emailId) });
		}

		return deleted.length;
	},

	// 标记为垃圾：只标记自己的邮件
	async markSpam(params: EmailIdsDto, userId: number): Promise<void> {
		const emailIdList = params.emailIds.map(Number).filter(Number.isFinite);
		await db().update(email).set({ isSpam: 1 }).where(
			and(
				eq(email.userId, userId),
				eq(email.type, emailConst.type.RECEIVE),
				inArray(email.emailId, emailIdList))
		).run();
	},

	// 不是垃圾，移回收件箱：只处理自己的邮件
	async unmarkSpam(params: EmailIdsDto, userId: number): Promise<void> {
		const emailIdList = params.emailIds.map(Number).filter(Number.isFinite);
		await db().update(email).set({ isSpam: 0 }).where(
			and(
				eq(email.userId, userId),
				inArray(email.emailId, emailIdList))
		).run();
	},

	// 清空垃圾箱：彻底删除当前用户当前邮箱里的全部垃圾邮件（附件按去重规则连带删除）
	async clearSpam(params: { accountId?: number; allReceive?: number }, userId: number): Promise<void> {
		const accountId = Number(params.accountId);
		let allReceive = params.allReceive === undefined ? NaN : Number(params.allReceive);
		if (Number.isNaN(allReceive)) {
			const accountRow = await accountService.selectById(accountId);
			allReceive = accountRow?.allReceive || 0;
		}
		const batchSize = 95;
		while (true) {
			const rows = await db()
				.select({ emailId: email.emailId })
				.from(email)
				.where(and(
					eq(email.userId, userId),
					eq(email.isSpam, 1),
					eq(email.isDel, isDel.NORMAL),
					allReceive ? undefined : eq(email.accountId, accountId),
				))
				.limit(batchSize)
				.all();
			if (!rows.length) {
				break;
			}
			await this.physicsDelete({ emailIds: rows.map(row => row.emailId) });
			if (rows.length < batchSize) {
				break;
			}
		}
	},

	// 回收站彻底删除：只删自己的、且真在回收站里的邮件（上游 ee8bc4b 的状态过滤，
	// 正常邮件误调此接口不会被物理删除），附件按去重规则连带删除。
	// fork 的 /email/physics-delete 与 /email/trashDelete 都走这里（不看 syncDelete 设置）。
	async physicsDeleteByUser(params: EmailIdsDto, userId: number): Promise<void> {
		const emailIdList = params.emailIds.map(Number).filter(Number.isFinite);
		const owned = await db().select({ emailId: email.emailId }).from(email)
			.where(and(eq(email.userId, userId), eq(email.isDel, emailConst.TRASH), inArray(email.emailId, emailIdList)))
			.all();
		const ownedIds = owned.map(row => row.emailId);
		if (ownedIds.length) {
			await this.physicsDelete({ emailIds: ownedIds });
		}
	},

	// 保存来信并上传附件。
	async receive(params: EmailInto, attachments: AttachmentDto[], r2domain: string): Promise<Email> {
		if (attachments.length) await attService.prepareAttachments(attachments);

		const cidAttList = attachments.filter(item => item.contentId);
		params.content = this.imgReplace(params.content ?? '', cidAttList, r2domain);
		const emailRow = await this.insertEmailWithAttachments(params, attachments);
		if (attachments.length) await attService.uploadAttachments(attachments, emailRow.emailId);
		return emailRow;
	},

	// 在同一批次写入邮件和附件。
	async insertEmailWithAttachments(params: EmailInto, attachments: AttachmentDto[]): Promise<Email & Partial<EmailDetailVo>> {
		const insertEmail = db().insert(email).values({ ...params, summary: this.toListText(params) }).returning();
		const sent = params.type === emailConst.type.SEND;
		if (!attachments.length) {
			const row = await insertEmail.get();
			return sent ? { ...row, attList: [] } : row;
		}

		// 本批次只插入一封自增主键的邮件，事务内不会穿插其他邮件写入。
		const insertedEmail = db().select({ emailId: email.emailId }).from(email)
			.orderBy(desc(email.emailId)).limit(1);
		const emailId = sql`${insertedEmail}`;
		const statements: [typeof insertEmail, ...BatchItem<'sqlite'>[]] = [insertEmail];
		// D1 每条 SQL 最多绑定 100 个参数，分组插入但只提交一次。
		const batchSize = 6;
		for (let i = 0; i < attachments.length; i += batchSize) {
			const rows = attachments.slice(i, i + batchSize).map(item => {
				if (!item.key) {
					throw new TypeError('Missing attachment key');
				}
				return {
					...item, key: item.key, type: typeof item.type === 'number' ? item.type : undefined,
					related: item.related == null ? null : String(item.related),
					emailId, userId: params.userId, accountId: params.accountId
				};
			});
			const insert = db().insert(att).values(rows);
			statements.push(sent ? insert.returning() : insert);
		}
		const [[emailRow], ...groups] = await db().batch(statements);
		return sent ? { ...emailRow, attList: groups.flat().filter(item => item.type === attConst.type.ATT) } : emailRow;
	},

	// 去重并校验收件地址。
	normalizeAddressList(value: unknown): string[] {
		if (value == null || value === '') {
			return [];
		}
		const list = Array.isArray(value) ? value : [value];
		const result = [];
		const seen = new Set();
		for (const item of list) {
			const address = String(item ?? '').trim();
			if (!address) {
				continue;
			}
			if (!verifyUtils.isEmail(address)) {
				throw new BizError(t('notEmail'));
			}
			const key = address.toLowerCase();
			if (seen.has(key)) {
				continue;
			}
			seen.add(key);
			result.push(address);
		}
		return result;
	},

	// 发送入口：公共校验、参数准备、渠道选择和结果汇总。
	async send(params: EmailSendDto & { skipForward?: boolean }, userId: number): Promise<EmailDetailVo[] | EmailPartialSendVo> {
		let {
			accountId, //发送账号id
			name, //发件人名字
			sendType, //发件类型
			emailId, //邮件id，如果是回复邮件会带
			receiveEmail, //收件人邮箱
			ccEmail, //抄送
			bccEmail, //密送
			text, //邮件纯文本
			content, //邮件内容
			subject, //邮件标题
			attachments = [] //附件
		} = params;

		ccEmail = this.normalizeAddressList(ccEmail);
		bccEmail = this.normalizeAddressList(bccEmail);
		const takenAddress = new Set((receiveEmail || []).map(item => String(item).toLowerCase()));
		ccEmail = ccEmail.filter(address => !takenAddress.has(address.toLowerCase()));
		ccEmail.forEach(address => takenAddress.add(address.toLowerCase()));
		bccEmail = bccEmail.filter(address => !takenAddress.has(address.toLowerCase()));

		const setting = await forkSettingService.query();
		const { resendTokens, sendkitTokens, brevoTokens, r2Domain, send, domainList } = setting;
		// Mailjet 多对密钥按域名存（'*' 为默认对），不是按域名 token 表
		const mailjetConfig = forkSettingService.mailjetConfig(setting);

		// 引用正文里的 /proxy?url= 还原成原始外链再发。
		content = proxyService.restoreHtml(content);
		let { imageDataList, html } = await attService.toImageUrlHtml(content);

		//判断是否关闭发件功能
		if (send === settingConst.send.CLOSE) {
			throw new BizError(t('disabledSend'), 403);
		}

		const userRow = await userService.selectById(userId);

		if (!userRow) {
			throw new BizError(t('authExpired'), 401);
		}

		const roleRow = await roleService.selectById(userRow.type);

		if (!roleRow) {
			throw new BizError(t('roleNotExist'));
		}

		// 分开发送不带抄送和密送。
		const separate = params.manyType === 'divide';
		if (separate) {
			ccEmail = [];
			bccEmail = [];
		}
		const copyCount = ccEmail.length + bccEmail.length;
		const quotaCount = receiveEmail.length + copyCount;

		//判断接收方是不是全部为站内邮箱
		const allInternal = [...receiveEmail, ...ccEmail, ...bccEmail].every(email => {
			const domain = '@' + emailUtils.getDomain(email);
			return domainList.includes(domain);
		});

		if (env().admin !== userRow.email) {

			//发件被禁用
			if (roleRow.sendType === roleConst.sendType.BAN) {
				throw new BizError(t('bannedSend'), 403);
			}

			//发件被禁用
			if (roleRow.sendType === roleConst.sendType.INTERNAL && !allInternal) {
				throw new BizError(t('onlyInternalSend'), 403);
			}

		}

		//如果不是管理员，权限设置了发送次数
		if (env().admin !== userRow.email && roleRow.sendCount) {

			if (Number(userRow.sendCount) >= roleRow.sendCount) {
				if (roleRow.sendType === roleConst.sendType.DAY) {
					throw new BizError(t('daySendLimit'), 403);
				}
				if (roleRow.sendType === roleConst.sendType.COUNT) {
					throw new BizError(t('totalSendLimit'), 403);
				}
			}

			if (Number(userRow.sendCount) + quotaCount > roleRow.sendCount) {
				if (roleRow.sendType === roleConst.sendType.DAY) {
					throw new BizError(t('daySendLack'), 403);
				}
				if (roleRow.sendType === roleConst.sendType.COUNT) {
					throw new BizError(t('totalSendLack'), 403);
				}
			}

		}

		const accountRow = await accountService.selectById(accountId);

		if (!accountRow) {
			throw new BizError(t('senderAccountNotExist'));
		}

		if (accountRow.userId !== userId) {
			throw new BizError(t('sendEmailNotCurUser'));
		}

		if (env().admin !== userRow.email) {
			//用户没有这个域名的使用权限
			if(!roleService.hasAvailDomainPerm(roleRow.availDomain, accountRow.email)) {
				throw new BizError(t('noDomainPermSend'),403)
			}

		}

		const domain = emailUtils.getDomain(accountRow.email);
		const resendToken = resendTokens[domain];
		const sendkitToken = (sendkitTokens || {})[domain];
		const brevoToken = (brevoTokens || {})[domain];
		// Mailjet 多对密钥按发件域名选对：该域名的对优先，其次全部域名默认对('*')，只配了一对时用那一对
		const mjPairs = mailjetConfig.pairs || {};
		const mjPair = mjPairs[domain] || mjPairs['*'] || (Object.keys(mjPairs).length === 1 ? Object.values(mjPairs)[0] : null);
		const mailjetPair = (mjPair && mjPair.apiKey && mjPair.secretKey) ? mjPair : null;
		const hasMailjet = !!mailjetPair;
		const useCloudflareEmail = !!env().email;

		//如果接收方存在站外邮箱，又没有发信服务
		if (!useCloudflareEmail && !resendToken && !sendkitToken && !brevoToken && !hasMailjet && !allInternal) {
			throw new BizError(t('noSendProvider'));
		}

		//没有发件人名字自动截取
		if (!name) {
			name = emailUtils.getName(accountRow.email);
		}

		let emailRow: Pick<Email, 'messageId'> = { messageId: null };

		//如果是回复邮件
		if (sendType === 'reply') {

			const original = emailId && await this.selectById(emailId);
			if (!original) {
				throw new BizError(t('notExistEmailReply'));
			}
			emailRow = original;

		}

		const sendParams = {
			name,
			accountEmail: accountRow.email,
			receiveEmail,
			ccEmail,
			bccEmail,
			subject,
			text,
			html,
			attachments: [...imageDataList, ...attachments],
			sendType,
			messageId: emailRow.messageId
		};

		if (imageDataList.length > 10) {
			throw new BizError(t('imageAttLimit'));
		}
		if (attachments.length > 10) {
			throw new BizError(t('attLimit'));
		}

		if (!allInternal) {
			const perMessageCount = (separate ? 1 : receiveEmail.length) + copyCount;
			if (perMessageCount > 50) {
				throw new BizError(t('recipientLimit'));
			}
		}

		// sendParams 用于渠道请求，saveParams 保留保存记录所需的账号、权限和附件数据。
		const recipientNames = await this.latestSenderNames([...receiveEmail, ...ccEmail, ...bccEmail]);
		const context: ForkDeliveryContext = {
			separate, allInternal, useCloudflareEmail, resendToken, sendkitToken, brevoToken, mailjetConfig: mailjetPair, sendParams,
			skipForward: params.skipForward === true,
			saveParams: {
				accountId, userId, name, subject, text, html,
				sendEmail: accountRow.email,
				ccEmail, bccEmail, recipientNames,
				messageId: emailRow.messageId,
				sendType, useCloudflareEmail, roleRow, r2Domain: r2Domain ?? '',
				imageDataList, attachments
			}
		};

		// 全部站内收件人走本地投递；存在站外收件人时优先 CF，其次 Resend，再次 Sendkit，再次 Brevo，最后 Mailjet。
		// 多服务商同时配置、同时生效，设置页的服务商切换只切换看哪个的配置，不改变发送优先级。
		// 选定一家后失败就直接抛错，不会自动换下一个服务商重试。
		// 例外：发件域名在设置里指定了默认服务商时，先试指定的；一封都没发出去就失败的话，
		// 按现行顺序依次试其余可用服务商（跳过刚失败的），全部失败才报错。已有邮件发出时不重试，避免重复发送。
		const providerSenders: Record<SendProviderName, () => AsyncGenerator<DeliveryVo>> = {
			cloudflare: () => this.sendCloudflare(context),
			mailjet: () => this.sendMailjet(context),
			resend: () => this.sendResend(context),
			sendkit: () => this.sendSendkit(context),
			brevo: () => this.sendBrevo(context)
		};
		const providerUsable: Record<SendProviderName, boolean> = {
			cloudflare: useCloudflareEmail,
			mailjet: hasMailjet,
			resend: !!resendToken,
			sendkit: !!sendkitToken,
			brevo: !!brevoToken
		};
		// 现行顺序（2026-12-10 恢复原顺序：Mailjet 挪回最后；2026-12-03~12-10 曾临时把 Mailjet 排第二攒量，见工单 4357168）
		const providerOrder: SendProviderName[] = ['cloudflare', 'resend', 'sendkit', 'brevo', 'mailjet'];
		const domainProvider = forkSettingService.sendProviderConfig(setting).domainSendProvider[domain] as SendProviderName | undefined;
		let attempts: (() => AsyncGenerator<DeliveryVo>)[];
		if (allInternal) {
			attempts = [() => this.sendInternal(context)];
		} else if (domainProvider && providerUsable[domainProvider]) {
			attempts = [domainProvider, ...providerOrder.filter(p => p !== domainProvider && providerUsable[p])]
				.map(p => providerSenders[p]);
		} else {
			attempts = [providerSenders[providerOrder.find(p => providerUsable[p]) || 'mailjet']];
		}

		const emailResults: EmailDetailVo[] = [];
		let sendError = '';

		// 渠道每完成一组发送并保存记录后返回结果，后续发送失败仍保留已完成部分。
		for (let i = 0; i < attempts.length; i++) {
			sendError = '';
			try {
				for await (const delivery of attempts[i]()) {
					if ('error' in delivery) {
						sendError = delivery.error.message;
						break;
					}

					emailResults.push(...delivery.emails);
				}
			} catch (e) {
				// 还有下一家可试且一封都没发出去时吞掉错误换下一家；否则原样抛出，保持现行行为
				if (i === attempts.length - 1 || emailResults.length > 0) throw e;
				sendError = e instanceof Error ? e.message : String(e);
			}
			if (!sendError || emailResults.length > 0) break;
		}

		if (!separate) {
			if (sendError) {
				throw new BizError(sendError);
			}
			return emailResults;
		}

		// 分开发送只返回尚未完成的收件人，供前端保留并重试。
		const sentRecipients = emailResults.flatMap(item =>
			JSON.parse(item.recipient ?? '[]').map((recipient: { address: string }) => recipient.address)
		);
		return {
			emails: emailResults,
			failedRecipients: sendParams.receiveEmail.filter(address => !sentRecipients.includes(address)),
			error: sendError
		};
	},

	// 站内发送：普通发送共用一条发件记录，分开发送则每人一条，再写入站内收件箱。
	async *sendInternal({ separate, sendParams, saveParams, skipForward }: ForkDeliveryContext): AsyncGenerator<DeliveryVo> {
		const recipientGroups = separate
			? sendParams.receiveEmail.map(address => [address])
			: [sendParams.receiveEmail];
		for (const receiveEmail of recipientGroups) {
			const emailResult = await this.saveSentEmail({ ...saveParams, receiveEmail });
			const inboxAddresses = [...receiveEmail, ...sendParams.ccEmail, ...sendParams.bccEmail];
			// 收件副本要连内嵌图记录一起复制（emailResult.attList 只含真正附件），否则收件方看不到图片标志
			const fullAttList = await attService.selectAllByEmailIds([emailResult.emailId]);
			const emailRowList = await this.HandleOnSiteEmail(inboxAddresses, emailResult, fullAttList);
			//系统通知（删除提醒、转发失败提醒）只站内投递，不再转发，避免提醒本身触发转发或转发失败循环
			if (!skipForward) {
				//转发改后台跑：发件响应不等转发完成，转发失败仍记日志（本身无重试）。
				//无 waitUntil 的本地环境由 waitUntil() 返回任务本身，这里 await 等它跑完。
				const forwardTask = this.forwardOnSiteEmail(emailRowList, { sendParams: { ...sendParams, receiveEmail } })
					.catch(e => console.error('转发失败：', e));
				await waitUntil(forwardTask);
			}
			yield { emails: [emailResult] };
		}
	},

	// CF 发送：普通发送一次提交所有收件人，分开发送逐人调用并保存结果。
	async *sendCloudflare({ separate, sendParams, saveParams }: DeliveryContextDto): AsyncGenerator<DeliveryVo> {
		const recipientGroups = separate
			? sendParams.receiveEmail.map(address => [address])
			: [sendParams.receiveEmail];
		for (const receiveEmail of recipientGroups) {
			let result;
			try {
				result = await this.sendByCloudflareEmail({ ...sendParams, receiveEmail });
			} catch (error) {
				if (!separate) {
					throw error;
				}
				// 分开发送遇到渠道错误即停止，已成功的记录由入口汇总。
				yield { error: { message: error instanceof Error ? error.message : String(error) } };
				return;
			}
			const emailResult = await this.saveSentEmail({
				...saveParams, receiveEmail, providerId: result.data.id
			});
			yield { emails: [emailResult] };
		}
	},

	// Resend 分开发送一次最多提交 100 封独立邮件，普通发送仍调用单封接口。
	async *sendResend({ separate, resendToken, sendParams, saveParams }: DeliveryContextDto): AsyncGenerator<DeliveryVo> {
		if (separate && sendParams.receiveEmail.length > 100) {
			throw new BizError(t('resendRecipientLimit'));
		}
		// 批量接口不支持附件，包含正文转换得到的内嵌附件。
		if (separate && sendParams.attachments.length > 0) {
			throw new BizError(t('resendSeparateAttachments'));
		}
		let result;
		try {
			result = separate
				? await this.sendBatchByResend(resendToken, sendParams)
				: await this.sendByResend(resendToken, sendParams);
		} catch (error) {
			if (!separate) {
				throw error;
			}
			yield { error: { message: error instanceof Error ? error.message : String(error) } };
			return;
		}
		if (result.error) {
			yield { error: result.error };
			return;
		}
		// 严格校验模式下，批量返回的邮件 ID 按提交顺序对应各收件人。
		const response = result.data;
		const items = 'data' in response
			? sendParams.receiveEmail.map((address, index) => ({
				receiveEmail: [address], id: response.data[index].id
			}))
			: [{ receiveEmail: sendParams.receiveEmail, id: response.id }];
		const emails = [];
		for (const item of items) {
			emails.push(await this.saveSentEmail({
				...saveParams, receiveEmail: item.receiveEmail, providerId: item.id
			}));
		}
		yield { emails };
	},

	// 逐个提交型渠道（Sendkit/Brevo/Mailjet）的通用发信生成器：普通发送一次提交所有收件人，
	// 分开发送逐人调用单封接口。Resend 不走这里——它用批量接口一次提交，返回结构不同。
	// sendOne 由各家薄包装传入（已绑定好 token/配置）。
	async *sendViaProvider({ separate, limitKey, sendOne, sendParams, saveParams }: {
		separate: boolean;
		limitKey: string;
		sendOne: (params: DeliveryDto) => Promise<{ data?: { id?: string }; error?: { message: string } }>;
		sendParams: DeliveryDto;
		saveParams: ForkDeliveryContext['saveParams'];
	}): AsyncGenerator<DeliveryVo> {
		if (separate && sendParams.receiveEmail.length > 100) {
			throw new BizError(t(limitKey));
		}
		const recipientGroups = separate
			? sendParams.receiveEmail.map(address => [address])
			: [sendParams.receiveEmail];
		for (const receiveEmail of recipientGroups) {
			let result;
			try {
				result = await sendOne({ ...sendParams, receiveEmail });
			} catch (error) {
				if (!separate) throw error;
				// 分开发送遇到渠道错误即停止，已成功的记录由入口汇总。
				yield { error: { message: error instanceof Error ? error.message : String(error) } };
				return;
			}
			if (result.error) {
				yield { error: result.error };
				return;
			}
			const emailResult = await this.saveSentEmail({
				...saveParams, receiveEmail, providerId: result.data?.id
			});
			yield { emails: [emailResult] };
		}
	},

	// Sendkit 无批量接口：普通发送一次提交所有收件人，分开发送逐人调用单封接口。
	async *sendSendkit({ separate, sendkitToken, sendParams, saveParams }: ForkDeliveryContext): AsyncGenerator<DeliveryVo> {
		yield* this.sendViaProvider({
			separate, limitKey: 'sendkitRecipientLimit',
			sendOne: (params) => this.sendBySendkit(sendkitToken ?? '', params),
			sendParams, saveParams
		});
	},

	// Brevo 支持一次提交多收件人：普通发送一次提交所有收件人，分开发送逐人调用单封接口。
	async *sendBrevo({ separate, brevoToken, sendParams, saveParams }: ForkDeliveryContext): AsyncGenerator<DeliveryVo> {
		yield* this.sendViaProvider({
			separate, limitKey: 'brevoRecipientLimit',
			sendOne: (params) => this.sendByBrevo(brevoToken ?? '', params),
			sendParams, saveParams
		});
	},

	// Mailjet 支持一次提交多收件人：普通发送一次提交所有收件人，分开发送逐人调用单封接口。
	// 链尾兜底：只有前面几家都没配置时才走到这里；未配置时抛明确错误，不静默失败。
	async *sendMailjet({ separate, mailjetConfig, sendParams, saveParams }: ForkDeliveryContext): AsyncGenerator<DeliveryVo> {
		if (!mailjetConfig?.apiKey || !mailjetConfig?.secretKey) {
			throw new BizError(t('mailjetNotConfigured'));
		}
		yield* this.sendViaProvider({
			separate, limitKey: 'mailjetRecipientLimit',
			sendOne: (params) => this.sendByMailjet(mailjetConfig, params),
			sendParams, saveParams
		});
	},

	// 一次解析全部收件地址的最近发件人名（分开发送也只查一次）
	async latestSenderNames(addresses: string[]): Promise<Map<string, string>> {
		const address = sql<string>`r.value`;
		const latest = db().select({ name: email.name })
			.from(email)
			.where(and(
				eq(sql`${email.sendEmail} COLLATE NOCASE`, address),
				eq(email.type, emailConst.type.RECEIVE),
				eq(email.isDel, isDel.NORMAL)
			))
			.orderBy(desc(email.emailId))
			.limit(1);

		const rows = await db().select({ address, name: sql<string>`${latest}` })
			.from(sql`json_each(${JSON.stringify(addresses)}) AS r`).all();
		return new Map(rows.map(({ address, name }) => [address, name?.trim() || emailUtils.getName(address)]));
	},

	// 各渠道共用的发件记录保存：恢复正文图片 URL、保存附件并更新发送计数。
	async saveSentEmail(params: SentEmailDto): Promise<EmailDetailVo> {

		const toRecipient = (address: string) => ({ address, name: params.recipientNames?.get(address) || '' });

		const {
			accountId, userId, name, subject, text, html, sendEmail, receiveEmail,
			ccEmail = [], bccEmail = [],
			providerId, messageId, sendType, useCloudflareEmail,
			roleRow, r2Domain, attachments
		} = params;

		const imageDataList = params.imageDataList.map(item => ({
			...item, type: attConst.type.EMBED, contentId: `<${item.contentId?.replace(/^<|>$/g, '')}>`
		}));

		const emailData: EmailInto = {
			sendEmail, name, subject, text, accountId, userId,
			senderEmail: sendEmail,
			toEmail: receiveEmail.join(', '),
			content: this.imgReplace(html, imageDataList, r2Domain),
			status: useCloudflareEmail ? emailConst.status.DELIVERED : emailConst.status.SENT,
			type: emailConst.type.SEND,
			unread: emailConst.unread.READ,
			resendEmailId: providerId,
			recipient: JSON.stringify(receiveEmail.map(toRecipient)),
			cc: JSON.stringify(ccEmail.map(toRecipient)),
			bcc: JSON.stringify(bccEmail.map(toRecipient))
		};
		if (sendType === 'reply') {
			emailData.inReplyTo = messageId;
			emailData.relation = messageId;
		}
		const deliveredCount = receiveEmail.length + ccEmail.length + bccEmail.length;
		if (roleRow.sendCount && roleRow.sendType !== roleConst.sendType.INTERNAL) {
			await userService.incrUserSendCount(deliveredCount, userId);
		}

		const files = await attService.prepareSendAttachments(attachments ?? []);
		const emailResult = await this.insertEmailWithAttachments(emailData, [...imageDataList, ...files]);
		await attService.uploadSentAttachments(imageDataList, files);

		const dateStr = dayjs().format('YYYY-MM-DD');
		const key = kvConst.SEND_DAY_COUNT + dateStr;
		const daySendTotal = Number(await kv().get(key)) + deliveredCount;
		await kv().put(key, JSON.stringify(daySendTotal), { expirationTtl: 60 * 60 * 24 });

		return { ...emailResult, attList: emailResult.attList ?? [] };
	},

	// 附件已在 Resend 处理器中校验，批量接口为每位收件人构造独立邮件。
	async sendBatchByResend(resendToken: string, params: DeliveryDto): Promise<CreateBatchResponse<{ batchValidation: 'strict' }>> {
		const resend = new Resend(resendToken);
		const sendForm: { from: string; subject: string; text: string; html: string; headers?: Record<string, string> } = {
			from: `${params.name} <${params.accountEmail}>`,
			subject: params.subject,
			text: params.text,
			html: params.html
		};
		if (params.sendType === 'reply' && params.messageId) {
			sendForm.headers = {
				'in-reply-to': params.messageId,
				'references': params.messageId
			};
		}
		return resend.batch.send(params.receiveEmail.map(address => ({
			...sendForm,
			to: [address],
			...(params.ccEmail.length > 0 ? { cc: params.ccEmail } : {}),
			...(params.bccEmail.length > 0 ? { bcc: params.bccEmail } : {})
		})), { batchValidation: 'strict' });
	},

	// 通过 Cloudflare 发送单封邮件。
	async sendByCloudflareEmail(params: DeliveryDto): Promise<CloudflareSendVo> {
		const sendForm: CloudflareEmailDto = {
			from: { email: params.accountEmail, name: params.name },
			to: [...params.receiveEmail],
			subject: params.subject
		};

		if (params.ccEmail.length > 0) {
			sendForm.cc = [...params.ccEmail];
		}

		if (params.bccEmail.length > 0) {
			sendForm.bcc = [...params.bccEmail];
		}

		if (params.text) {
			sendForm.text = params.text;
		}

		if (params.html) {
			sendForm.html = params.html;
		}

		const attachments = await this.toCloudflareAttachments(params.attachments);
		if (attachments.length > 0) {
			sendForm.attachments = attachments;
		}

		if (params.sendType === 'reply' && params.messageId) {
			sendForm.headers = {
				'in-reply-to': params.messageId,
				'references': params.messageId
			};
		}

		const sender = env().email;
		if (!sender) throw new Error('Email binding is not available');
		const result = await sender.send(sendForm);

		return {
			data: {
				id: result.messageId
			}
		};
	},

	// 通过 Resend 发送单封邮件。
	async sendByResend(resendToken: string, params: DeliveryDto): Promise<CreateEmailResponse> {
		const resend = new Resend(resendToken);

		const sendForm: CreateEmailOptions = {
			from: `${params.name} <${params.accountEmail}>`,
			to: [...params.receiveEmail],
			subject: params.subject,
			text: params.text,
			html: params.html,
			attachments: await this.toResendAttachments(params.attachments)
		};

		if (params.ccEmail.length > 0) {
			sendForm.cc = [...params.ccEmail];
		}

		if (params.bccEmail.length > 0) {
			sendForm.bcc = [...params.bccEmail];
		}

		if (params.sendType === 'reply' && params.messageId) {
			sendForm.headers = {
				'in-reply-to': params.messageId,
				'references': params.messageId
			};
		}

		return await resend.emails.send(sendForm);
	},

	async sendBySendkit(sendkitToken: string, params: DeliveryDto): Promise<{ data?: { id?: string }; error?: { message: string } }> {
		const sendForm: Record<string, unknown> = {
			from: `${params.name} <${params.accountEmail}>`,
			to: [...params.receiveEmail],
			subject: params.subject,
			text: params.text,
			html: params.html
		};

		if (params.ccEmail.length > 0) {
			sendForm.cc = [...params.ccEmail];
		}

		if (params.bccEmail.length > 0) {
			sendForm.bcc = [...params.bccEmail];
		}

		const attachments = await this.toSendkitAttachments(params.attachments);
		if (attachments.length > 0) {
			sendForm.attachments = attachments;
		}

		if (params.sendType === 'reply' && params.messageId) {
			sendForm.headers = {
				'in-reply-to': params.messageId,
				'references': params.messageId
			};
		}

		const response = await fetch('https://api.sendkit.dev/emails', {
			method: 'POST',
			headers: {
				'Authorization': `Bearer ${sendkitToken}`,
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(sendForm)
		});

		const result = await response.json().catch(() => ({})) as { id?: string; message?: string; error?: string };

		if (!response.ok) {
			return { error: { message: result.message || result.error || `Sendkit error: ${response.status}` } };
		}

		return { data: { id: result.id } };
	},

	async toSendkitAttachments(attachments: AttachmentDto[] = []) {
		const resendAttachments = await this.toResendAttachments(attachments);

		return resendAttachments.map(attachment => {
			const item: { filename: string; content: string | Buffer; content_type?: string; content_id?: string } = {
				filename: String(attachment.filename || 'file'),
				content: attachment.content as string,
				content_type: attachment.contentType
			};

			if (attachment.contentId) {
				item.content_id = attachment.contentId.replace(/^<|>$/g, '');
			}

			return item;
		});
	},

	async sendByBrevo(brevoToken: string, params: DeliveryDto): Promise<{ data?: { id?: string }; error?: { message: string } }> {
		const sendForm: Record<string, unknown> = {
			sender: { name: params.name, email: params.accountEmail },
			to: params.receiveEmail.map(email => ({ email })),
			subject: params.subject,
			textContent: params.text,
			htmlContent: params.html
		};

		if (params.ccEmail.length > 0) {
			sendForm.cc = params.ccEmail.map(email => ({ email }));
		}

		if (params.bccEmail.length > 0) {
			sendForm.bcc = params.bccEmail.map(email => ({ email }));
		}

		const attachments = await this.toBrevoAttachments(params.attachments);
		if (attachments.length > 0) {
			sendForm.attachment = attachments;
		}

		if (params.sendType === 'reply' && params.messageId) {
			sendForm.headers = {
				'In-Reply-To': params.messageId,
				'References': params.messageId
			};
		}

		const response = await fetch('https://api.brevo.com/v3/smtp/email', {
			method: 'POST',
			headers: {
				'accept': 'application/json',
				'api-key': brevoToken,
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(sendForm)
		});

		const result = await response.json().catch(() => ({})) as { messageId?: string; message?: string; error?: string };

		if (!response.ok) {
			return { error: { message: result.message || result.error || `Brevo error: ${response.status}` } };
		}

		return { data: { id: result.messageId } };
	},

	async toBrevoAttachments(attachments: AttachmentDto[] = []) {
		const resendAttachments = await this.toResendAttachments(attachments);

		return resendAttachments.map(attachment => {
			const item: { name: string; content: string | Buffer; contentId?: string } = {
				name: String(attachment.filename || 'file'),
				content: attachment.content as string
			};

			if (attachment.contentId) {
				item.contentId = attachment.contentId.replace(/^<|>$/g, '');
			}

			return item;
		});
	},

	async sendByMailjet(mailjetConfig: MailjetPair, params: DeliveryDto): Promise<{ data?: { id?: string }; error?: { message: string } }> {
		const message: Record<string, unknown> = {
			From: { Email: params.accountEmail, Name: params.name },
			To: params.receiveEmail.map(email => ({ Email: email, Name: '' })),
			Subject: params.subject,
			TextPart: params.text,
			HTMLPart: params.html
		};

		if (params.ccEmail.length > 0) {
			message.Cc = params.ccEmail.map(email => ({ Email: email, Name: '' }));
		}

		if (params.bccEmail.length > 0) {
			message.Bcc = params.bccEmail.map(email => ({ Email: email, Name: '' }));
		}

		const attachments = await this.toMailjetAttachments(params.attachments);
		if (attachments.length > 0) {
			message.Attachments = attachments;
		}

		if (params.sendType === 'reply' && params.messageId) {
			message.Headers = {
				'In-Reply-To': params.messageId,
				'References': params.messageId
			};
		}

		const response = await fetch('https://api.mailjet.com/v3.1/send', {
			method: 'POST',
			headers: {
				'Authorization': `Basic ${btoa(`${mailjetConfig.apiKey}:${mailjetConfig.secretKey}`)}`,
				'Content-Type': 'application/json'
			},
			body: JSON.stringify({ Messages: [message] })
		});

		const rawText = await response.text().catch(() => '');
		// Mailjet MessageID 是 64 位整数，超过 JS 安全整数（2^53），response.json() 解析再 String() 会丢精度
		// （实测：真实 1152921546932127606 存成 1152921546932127500，拿去查 v3 会 404）。
		// 先从原始文本里用正则把第一个 MessageID（即 To[0] 的）抠成字符串，再解析其余字段。
		const result = ((): {
			Messages?: { Status?: string; Errors?: { ErrorMessage?: string }[]; To?: { MessageID?: number }[] }[];
			ErrorMessage?: string;
			message?: string;
		} => { try { return JSON.parse(rawText); } catch { return {}; } })();
		const mjMessage = result.Messages?.[0];
		const mjError = mjMessage?.Errors?.[0];
		// 正则没抠到时回落解析值（可能丢精度，但总比存空强；正常返回正则一定能抠到）
		const rawMessageId = rawText.match(/"MessageID"\s*:\s*(\d+)/)?.[1]
			?? (mjMessage?.To?.[0]?.MessageID != null ? String(mjMessage.To[0].MessageID) : undefined);

		if (!response.ok || mjMessage?.Status === 'error') {
			return { error: { message: mjError?.ErrorMessage || result.ErrorMessage || result.message || `Mailjet error: ${response.status}` } };
		}

		return { data: { id: rawMessageId } };
	},

	async toMailjetAttachments(attachments: AttachmentDto[] = []) {
		const resendAttachments = await this.toResendAttachments(attachments);

		return resendAttachments.map(attachment => {
			const item: { ContentType: string; Filename: string; Base64Content: string | Buffer; ContentID?: string } = {
				ContentType: attachment.contentType || 'application/octet-stream',
				Filename: String(attachment.filename || 'file'),
				Base64Content: attachment.content as string
			};

			if (attachment.contentId) {
				item.ContentID = attachment.contentId.replace(/^<|>$/g, '');
			}

			return item;
		});
	},

	// 转换为 Cloudflare 附件。
	async toCloudflareAttachments(attachments: AttachmentDto[]): Promise<CloudflareAttachmentVo[]> {
		const arrayBufferAttachments = await this.toArrayBufferAttachments(attachments);

		return arrayBufferAttachments.map(attachment => {
			const item = {
				content: attachment.content,
				filename: attachment.filename ?? 'file',
				type: attachment.mimeType || attachment.contentType || (typeof attachment.type === 'string' && attachment.type) || 'application/octet-stream'
			};

			return attachment.contentId
				? { ...item, disposition: 'inline', contentId: attachment.contentId.replace(/^<|>$/g, '') }
				: { ...item, disposition: 'attachment' };
		});
	},

	// 转换为 Resend 附件。
	async toResendAttachments(attachments: AttachmentDto[] = []): Promise<Attachment[]> {
		const result = [];

		for (const attachment of attachments) {
			const content = await this.toAttachmentBase64(attachment);
			if (!content) {
				continue;
			}

			result.push({
				filename: attachment.filename ?? 'file',
				contentId: attachment.contentId ?? undefined,
				content,
				contentType: attachment.contentType || attachment.mimeType || (typeof attachment.type === 'string' && attachment.type) || 'application/octet-stream'
			});
		}

		return result;
	},

	// 转换为二进制附件。
	async toArrayBufferAttachments(attachments: AttachmentDto[] = []): Promise<BinaryAttachmentVo[]> {
		const result = [];

		for (const attachment of attachments) {
			const content = await this.toAttachmentArrayBuffer(attachment);
			if (!content) {
				continue;
			}

			result.push({ ...attachment, content });
		}

		return result;
	},

	// 获取附件的 Base64 内容。
	async toAttachmentBase64(attachment: AttachmentDto): Promise<string | null> {
		let content = attachment.content;

		if (!content) {
			return null;
		}

		if (typeof content === 'string') {
			if (content.startsWith('data:')) {
				content = content.split(',')[1] || content;
			}
			return content.replace(/\s+/g, '');
		}

		const arrayBuffer = await this.toAttachmentArrayBuffer(attachment);
		if (!arrayBuffer) {
			return null;
		}

		const bytes = new Uint8Array(arrayBuffer);
		let binary = '';

		for (let i = 0; i < bytes.length; i += 0x8000) {
			binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
		}

		return btoa(binary);
	},

	// 读取附件二进制内容。
	async toAttachmentArrayBuffer(attachment: AttachmentDto): Promise<ArrayBuffer | null> {
		let content = attachment.content;

		if (!content) {
			return null;
		}

		if (content instanceof ArrayBuffer) {
			return content;
		}

		if (content instanceof Uint8Array) {
			return new Uint8Array(content).buffer;
		}

		if (typeof content === 'string') {
			if (content.startsWith('data:')) {
				content = content.split(',')[1] || content;
			}
			return fileUtils.base64ToUint8Array(content.replace(/\s+/g, '')).buffer;
		}

		return content;
	},

	//处理站内邮件发送
	async HandleOnSiteEmail(receiveEmail: string[], sendEmailData: EmailDetailVo, attList: Att[]): Promise<Email[]> {

		const { noRecipient  } = await settingService.query();

		//查询所有收件人账号信息
		let accountList = await db().select().from(account).where(inArray(sql`${account.email} COLLATE NOCASE`, receiveEmail)).all();

		// 对于含+未精确匹配的收件人，获取基础地址账号
		const plusEmails = receiveEmail.filter(
			e => e.includes('+') && !accountList.some(a => a.email.toLowerCase() === e.toLowerCase())
		);
		const baseAccounts = [];
		if (plusEmails.length > 0) {
			const baseEmails = [...new Set(
				plusEmails.map(e => emailUtils.getBaseEmail(e)).filter(Boolean)
			)];
			const existing = new Set(accountList.map(a => a.email.toLowerCase()));
			const needed = baseEmails.filter(e => !existing.has(e.toLowerCase()));
			if (needed.length > 0) {
				const rows = await db().select().from(account)
					.where(inArray(sql`${account.email} COLLATE NOCASE`, needed)).all();
				baseAccounts.push(...rows);
			}
		}

		// 合并精确匹配和基础地址匹配的账号用于权限查询
		const allAccounts = [...accountList, ...baseAccounts];

		//查询所有收件人权限身份
		const userIds = allAccounts.map(accountRow => accountRow.userId);
		let roleList = await roleService.selectByUserIds(userIds);

		//封装数据库准备保存到数据库
		const emailDataList = [];

		for (const email of receiveEmail) {

			//把发件人邮件改成收件
			const emailValues: EmailInto = {...sendEmailData}
			emailValues.unread = emailConst.unread.UNREAD;
			emailValues.bcc = '[]';
			emailValues.status = emailConst.status.RECEIVE;
			emailValues.type = emailConst.type.RECEIVE;
			emailValues.toEmail = email;
			emailValues.toName = emailUtils.getName(email);
			delete emailValues.emailId;

			let accountRow = allAccounts.find(accountRow => accountRow.email.toLowerCase() === email.toLowerCase());

			// 精确匹配不到时回退到主地址（去掉 +tag）
			if (!accountRow && email.includes('+')) {
				const baseEmail = emailUtils.getBaseEmail(email);
				accountRow = allAccounts.find(accountRow => accountRow.email.toLowerCase() === baseEmail.toLowerCase());
			}

			//如果收件人存在就把邮件信息改成收件人的
			if (accountRow) {

				//设置给收件人保存
				emailValues.userId = accountRow.userId;
				emailValues.accountId = accountRow.accountId;
				emailValues.type = emailConst.type.RECEIVE;
				emailValues.status = emailConst.status.RECEIVE;

				const roleRow = roleList.find(roleRow => roleRow.userId === accountRow.userId);

				if (!roleRow) {
					throw new BizError(t('roleNotExist'));
				}
				const { banEmail, availDomain } = roleRow;

				//如果收件人没有这个域名的使用权限和有邮件拦截，就把邮件改为拒收状态
				if (email !== env().admin) {

					if (!roleService.hasAvailDomainPerm(availDomain, email)) {
						emailValues.status = emailConst.status.BOUNCED;
						emailValues.message = `The recipient <${email}> is not authorized to use this domain.`;
					} else if(roleService.isBanEmail(banEmail, sendEmailData.sendEmail ?? '')) {
						emailValues.status = emailConst.status.BOUNCED;
						emailValues.message = `The recipient <${email}> is disabled from receiving emails.`;
					}

				}

				emailDataList.push(emailValues);

			} else {

				//设置无收件人邮件信息
				emailValues.userId = 0;
				emailValues.accountId = 0;
				emailValues.type = emailConst.type.RECEIVE;
				emailValues.status = emailConst.status.NOONE;

				//如果无人收件关闭改为拒收
				if (noRecipient === settingConst.noRecipient.CLOSE) {
					emailValues.status = emailConst.status.BOUNCED;
					emailValues.message = `Recipient not found: <${email}>`;
				}

				emailDataList.push(emailValues);

			}

		}

		//保存邮件
		const receiveEmailList = emailDataList.filter(emailRow => emailRow.status === emailConst.status.RECEIVE || emailRow.status === emailConst.status.NOONE);
		const emailRowList = [];

		for (const emailData of receiveEmailList) {

			const emailRow = await db().insert(email).values(emailData).returning().get();
			emailRowList.push(emailRow);
			// 站内信同样：有 userId 推收件箱，无人收件只推全部邮件。
			notifyMailWs(emailRow);

			//设置附件保存
			for (const attRow of attList) {
				const attValues: AttInto = {...attRow};
				attValues.emailId = emailRow.emailId;
				attValues.accountId = emailRow.accountId;
				attValues.userId = emailRow.userId;
				delete attValues.attId;
				await db().insert(att).values(attValues).run();
			}

		}

		const bouncedEmail = emailDataList.find(emailRow => emailRow.status === emailConst.status.BOUNCED);


		const status = bouncedEmail ? emailConst.status.BOUNCED : emailConst.status.DELIVERED;
		let message = ''
		//如果有拒收邮件，就把发件人的邮件改成拒收
		if (bouncedEmail) {
			const messageJson = { message: bouncedEmail.message };
			message = JSON.stringify(messageJson);
		}

		await db().update(email).set({ status, message: message }).where(eq(email.emailId, sendEmailData.emailId)).run();

		return emailRowList;
	},

	// 转发失败提醒：给管理员发一封站内通知（跳过转发，避免提醒本身再触发转发循环）。
	// 同一转发地址 30 分钟内只提醒一次，避免转发持续故障时刷屏。
	// 提醒本身绝不能抛错影响邮件流程，全程 try/catch，只记日志。
	// 系统通知发件账号：优先用系统设置里的通知邮箱，留空或邮箱不存在时退回管理员账号；
	// 发送时实时查设置，换邮箱只影响之后的新通知，已发送的通知不受影响
	async getNotifySender(): Promise<Account | undefined | null> {
		const setting = await forkSettingService.query().catch(() => null);
		// 系统通知总开关（默认开）：关了之后转发失败、备份失败、管理员删除三类提醒都不发；
		// 三类提醒都走这里取发件人，返回 null 即全部停发
		if (forkSettingService.notifyFlag(setting, 'notifyStatus') === settingConst.notifyStatus.CLOSE) return null;
		const notifyEmail = setting?.notifyEmail?.trim();
		if (notifyEmail) {
			const notify = await db().select().from(account).where(eq(account.email, notifyEmail)).get();
			if (notify) return notify;
			console.warn(`通知邮箱 ${notifyEmail} 不存在，退回管理员账号发送`);
		}
		return await db().select().from(account).where(eq(account.email, env().admin ?? '')).get();
	},

	// 转发失败提醒开关（默认开，1=开、0=关，与管理员删除通知开关同约定）：只停这一类，总开关另在 getNotifySender 里管
	async isForwardFailNotifyEnabled(): Promise<boolean> {
		const setting = await forkSettingService.query().catch(() => null);
		return forkSettingService.notifyFlag(setting, 'forwardFailNotify') !== 0;
	},

	// 备份失败提醒开关（默认开，1=开、0=关）：只停这一类，总开关另在 getNotifySender 里管
	async isBackupFailNotifyEnabled(): Promise<boolean> {
		const setting = await forkSettingService.query().catch(() => null);
		return forkSettingService.notifyFlag(setting, 'backupFailNotify') !== 0;
	},

	async notifyForwardFailed({ address, rows, error, accountId }: {
		address: string;
		rows: Email[];
		error: unknown;
		accountId?: number;
	}): Promise<void> {
		try {
			if (!await this.isForwardFailNotifyEnabled()) return;
			const sender = await this.getNotifySender();
			if (!sender) return;
			// 通知发给该邮箱的拥有者；没带账号时退回管理员
			let targetEmail = env().admin ?? '';
			if (accountId) {
				const owner = await accountService.selectById(accountId);
				if (owner) targetEmail = owner.email;
			}
			const kvStore = kv();
			if (kvStore) {
				try {
					const throttleKey = `forward-notify-last:${accountId || 'admin'}:${address}`;
					const last = await kvStore.get(throttleKey);
					if (last && Date.now() - Number(last) < 30 * 60 * 1000) return;
					await kvStore.put(throttleKey, String(Date.now()));
				} catch (e) {
					console.error('转发提醒节流读写失败：', e);
				}
			}
			// 目标未验证时自动加进 Cloudflare 目标地址（CF 会自动发验证邮件）；没配 Token 时保持手动指引
			let verifyAction: string | null = null;
			const errorMessage = error instanceof Error ? error.message : String((error as { message?: string })?.message || error || '');
			if (/not (a )?verified|unverified/i.test(errorMessage)) {
				verifyAction = 'manual';
				if (forkEnv().cf_routing_token && forkEnv().cf_account_id) {
					const auto = await this.ensureDestinationVerified(address);
					if (auto !== 'failed') verifyAction = auto;
				}
			}
			const notice = buildForwardFailNotice(address, rows, error, verifyAction);
			await this.send({
				accountId: sender.accountId,
				name: '系统通知',
				receiveEmail: [targetEmail],
				subject: notice.subject,
				content: notice.html,
				text: notice.text,
				skipForward: true
			} as EmailSendDto & { skipForward: boolean }, sender.userId);
		} catch (e) {
			console.error('转发失败提醒发送失败：', e);
		}
	},

	// 把目标地址加进 Cloudflare 目标地址列表，CF 会自动往该邮箱发验证邮件
	// 返回 added（已加，验证邮件已发）/ exists（之前已加过）/ verified（已验证通过）/ failed（没加上）
	async ensureDestinationVerified(address: string): Promise<string> {
		const kvStore = kv();
		const autoKey = `forward-autoadd:${address}`;
		try {
			if (kvStore) {
				const prev = await kvStore.get(autoKey);
				if (prev) {
					const rec = JSON.parse(prev) as { status?: string; time?: number };
					if (rec.status === 'added' && rec.time && Date.now() - rec.time < 24 * 3600 * 1000) return 'exists';
				}
			}
		} catch (e) {
			console.error('自动添加节流读取失败：', e);
		}
		try {
			const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${forkEnv().cf_account_id}/email/routing/addresses`, {
				method: 'POST',
				headers: { 'Authorization': `Bearer ${forkEnv().cf_routing_token}`, 'Content-Type': 'application/json' },
				body: JSON.stringify({ email: address })
			});
			const data = await res.json() as { success?: boolean; result?: { verified?: boolean }; errors?: { message?: string }[] };
			if (data.success) {
				if (data.result?.verified) return 'verified';
				try {
					if (kvStore) await kvStore.put(autoKey, JSON.stringify({ status: 'added', time: Date.now() }));
				} catch (e) {
					console.error('自动添加节流写入失败：', e);
				}
				return 'added';
			}
			const msg = data.errors?.[0]?.message || '';
			if (/already exists/i.test(msg)) return 'exists';
			console.error('自动添加目标地址失败：', msg);
			return 'failed';
		} catch (e) {
			console.error('自动添加目标地址异常：', e);
			return 'failed';
		}
	},

	// 规则转发名单匹配（两种方式共存，名单只有一个，匹配方式决定怎么解读它）：
	// mailbox=跟收件邮箱地址比（默认，旧行为），user=跟收件邮箱所属用户的登录邮箱比。
	// 名单按逗号切、去空格、转小写再比；被比的地址为空时不匹配。
	matchForwardRule({ ruleEmail, userEmail, toEmail, ruleMatch }: {
		ruleEmail: string;
		userEmail?: string;
		toEmail?: string;
		ruleMatch?: string;
	}): boolean {
		const list = String(ruleEmail || '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean);
		if (ruleMatch === 'user' || (ruleMatch === undefined && toEmail === undefined && userEmail !== undefined)) {
			return !!(userEmail && list.includes(String(userEmail).toLowerCase()));
		}
		return !!(toEmail && list.includes(String(toEmail).toLowerCase()));
	},

	//站内邮件不经过 email 事件，在这里按转发规则推送
	async forwardOnSiteEmail(emailRowList: Email[], { sendParams }: Pick<DeliveryContextDto, 'sendParams'>): Promise<void> {

		const setting = await forkSettingService.query();
		const { tgBotStatus, tgChatId } = forkSettingService.tgConfig(setting);
		const { webhookStatus, webhookUrl, webhookRetry, webhookSecret } = forkSettingService.webhookConfig(setting);
		const { ruleEmail, ruleType, ruleMatch } = forkSettingService.globalForward(setting);

		// 转发规则只影响 TG 与 Webhook 推送
		let notifyRows = emailRowList;
		if (ruleType === settingConst.ruleType.RULE) {
			if (ruleMatch === 'user') {
				// 按用户：批量查收件邮箱所属用户的登录邮箱再过滤
				const userIds = [...new Set(emailRowList.map(row => row.userId).filter(Boolean))];
				const userRows = userIds.length
					? await db().select({ userId: user.userId, email: user.email }).from(user).where(inArray(user.userId, userIds)).all()
					: [];
				const userEmailById: Record<number, string> = Object.fromEntries(userRows.map(row => [row.userId, row.email]));
				notifyRows = emailRowList.filter(emailRow => this.matchForwardRule({
					ruleEmail,
					userEmail: userEmailById[emailRow.userId],
					ruleMatch
				}));
			} else {
				// 按邮箱：跟收件邮箱地址比
				notifyRows = emailRowList.filter(emailRow => this.matchForwardRule({
					ruleEmail,
					toEmail: emailRow.toEmail,
					ruleMatch
				}));
			}
		}

		for (const emailRow of notifyRows) {

			//转发到TG
			if (tgBotStatus === settingConst.tgBotStatus.OPEN && tgChatId) {
				await telegramService.sendEmailToBot(emailRow);
			}

			//转发到 Webhook
			if (webhookStatus === settingConst.webhookStatus.OPEN && webhookUrl) {
				await webhookService.sendEmail(emailRow, webhookUrl, webhookRetry, webhookSecret);
			}

		}

		//按收件账号转发到其他邮箱。发件人用站内实际发件人，信头收件人保留原收件人，信封送到已验证地址。
		//同一目标地址的收件行合并成一次发送，失败时按账号分别通知各自的拥有者。
		const accountIds = [...new Set(emailRowList.map(row => row.accountId).filter(Boolean))];
		if (accountIds.length === 0) {
			return;
		}
		const accounts = await db().select().from(account).where(inArray(account.accountId, accountIds)).all();
		const accountById = new Map(accounts.map(a => [a.accountId, a]));
		const groups = new Map<string, { rows: Email[]; accountIds: Set<number> }>();
		for (const row of emailRowList) {
			const acc = accountById.get(row.accountId);
			if (!acc || acc.forwardStatus !== settingConst.forwardStatus.OPEN || !acc.forwardEmail) {
				continue;
			}
			// 不符合该账号转发规则的邮件不转发，只留收件箱
			if (!matchesForwardRule(acc, { from: row.sendEmail ?? '', subject: row.subject ?? '' })) {
				continue;
			}
			for (const target of acc.forwardEmail.split(',').map(s => s.trim()).filter(Boolean)) {
				let group = groups.get(target);
				if (!group) {
					group = { rows: [], accountIds: new Set() };
					groups.set(target, group);
				}
				group.rows.push(row);
				group.accountIds.add(acc.accountId);
			}
		}
		if (groups.size === 0) {
			return;
		}
		const attachments = await this.toCloudflareAttachments(sendParams.attachments || []);
		await Promise.all([...groups.entries()].map(async ([address, group]) => {
			const params = {
				...sendParams,
				attachments,
				receiveEmail: group.rows.map(row => ({ address: row.toEmail, name: row.toName || '' })).filter(item => item.address)
			};
			try {
				const result = await forwardMime.send(env().forward, params, address);
				if (result?.error) {
					console.error(`转发邮箱 ${address} 失败：`, result.error);
					for (const accountId of group.accountIds) {
						await this.notifyForwardFailed({ address, rows: group.rows.filter(r => r.accountId === accountId), error: result.error, accountId });
					}
				}
			} catch (e) {
				console.error(`转发邮箱 ${address} 失败：`, e);
				for (const accountId of group.accountIds) {
					await this.notifyForwardFailed({ address, rows: group.rows.filter(r => r.accountId === accountId), error: e, accountId });
				}
			}
		}));

	},

	// 替换正文 CID 图片。
	imgReplace(content: string, cidAttList: AttachmentDto[], r2domain: string): string {

		if (!content) {
			return ''
		}

		const images = imageTags(content);

		const useAtts = []

		for (const img of images) {

			const src = img.attrs.get('src');
			if (src && src.startsWith('cid:') && cidAttList) {

				const cid = src.replace(/^cid:/, '');
				const attCidIndex = cidAttList.findIndex(cidAtt => cidAtt.contentId?.replace(/^<|>$/g, '') === cid);

				if (attCidIndex > -1) {
					const cidAtt = cidAttList[attCidIndex];
					img.attrs.set('src', '{{domain}}' + cidAtt.key);
					useAtts.push(cidAtt)
				}

			}

			r2domain = domainUtils.toOssDomain(r2domain)

			if (src && src.startsWith(r2domain + '/')) {
				img.attrs.set('src', src.replace(r2domain + '/', '{{domain}}'));
			}

		}

		useAtts.forEach(att => {
			att.type = attConst.type.EMBED
		})

		return renderTags(content, images);
	},

	// 查询指定邮件。
	selectById(emailId: number): Promise<Email | undefined> {
		return db().select().from(email).where(
			and(eq(email.emailId, emailId),
				eq(email.isDel, isDel.NORMAL)))
			.get();
	},

	// 批量取邮件行（删前取通知所需字段，含已软删的）
	// D1 单条语句最多 100 个绑定参数（2026-11-20 实测：100 个通过，101 个报 too many SQL variables）；
	// inArray 每 id 占 1 个参数，超 100 个 id 必须分批（与 clearSpam/cleanSpam 的 batchSize=95 同一个口径）
	async selectByIds(emailIds: number[]): Promise<DeletedEmailRow[]> {
		const ids = emailIds.map(Number).filter(n => !isNaN(n));
		if (ids.length === 0) return [];
		const rows: DeletedEmailRow[] = [];
		for (let i = 0; i < ids.length; i += 95) {
			const chunk = await db().select({
				emailId: email.emailId,
				userId: email.userId,
				accountId: email.accountId,
				subject: email.subject,
				sendEmail: email.sendEmail,
				name: email.name,
				type: email.type,
				createTime: email.createTime,
			}).from(email).where(inArray(email.emailId, ids.slice(i, i + 95))).all();
			rows.push(...chunk);
		}
		return rows;
	},

	// 增量拉取收件箱。
	async latest(params: EmailLatestDto, userId: number): Promise<(InferRow<typeof emailListRow> & { accountId: number; isSpam: number; trashTime: string | null })[]> {

		let { emailId, accountId, allReceive } = params;

		if (allReceive === undefined) {
			let accountRow = await accountService.selectById(accountId);
			if (!accountRow) {
				throw new BizError(t('noUserAccount'));
			}
			allReceive = accountRow.allReceive ? accountConst.allReceive.OPEN : accountConst.allReceive.CLOSE;
		}

		const list = await db().select({ ...emailListRow, accountId: email.accountId, isSpam: email.isSpam, trashTime: email.trashTime }).from(email)
			.innerJoin(
				account,
				eq(account.accountId, email.accountId)
			)
			.where(
				and(
					gt(email.emailId, emailId),
					eq(email.folderId, 0),
					eq(email.userId, userId),
					eq(email.isDel, isDel.NORMAL),
					eq(email.isSpam, 0),
					eq(account.isDel, isDel.NORMAL),
					allReceive === accountConst.allReceive.OPEN ? undefined : eq(email.accountId, accountId),
					eq(email.type, emailConst.type.RECEIVE)
				))
			.orderBy(desc(email.emailId))
			.limit(50);

		await this.fillMissingSummaries(list);
		return list;
	},

	// 取同一批发送的全部邮件 id（发件份 + 收件份），供全部邮件成对删除用
	// 配对 key 与列表去重一致：发件人 + 主题 + 创建时间（秒）+ 收件人名单
	// D1 单条语句最多 100 个绑定参数：配对查询每 id 占 4 个参数，26 个 id 就超限；
	// 按每批 20 个 id 分批查（首查 20 参数，配对查至多 80 参数），结果汇总去重
	async expandToSendGroup(emailIds: number[]): Promise<number[]> {
		const allGroupIds = new Set<number>();
		let foundAny = false;
		for (let i = 0; i < emailIds.length; i += 20) {
			const chunkIds = emailIds.slice(i, i + 20);
			const rows = await db().select({
				sendEmail: email.sendEmail,
				subject: email.subject,
				createTime: email.createTime,
				recipient: email.recipient,
			}).from(email).where(inArray(email.emailId, chunkIds)).all();
			if (rows.length === 0) continue;
			foundAny = true;
			const group = await db().select({ emailId: email.emailId }).from(email).where(
				or(...rows.map(row => and(
					sql`${email.sendEmail} IS ${row.sendEmail}`,
					sql`${email.subject} IS ${row.subject}`,
					eq(email.createTime, row.createTime),
					sql`${email.recipient} IS ${row.recipient}`,
				)))
			).all();
			for (const g of group) allGroupIds.add(g.emailId);
		}
		// 全部 id 在库里都不存在时返回原 id（与改前一致：调用方继续走删除流程，各步都是空操作）
		if (!foundAny) return emailIds;
		return [...allGroupIds];
	},

	// 按邮件 ID 彻底删除。返回实际传入的 id 列表（fork 调用方要用）。
	async physicsDelete(params: EmailIdsDto): Promise<number[]> {
		const emailIds = params.emailIds;
		await attService.removeByEmailIds(emailIds);
		await starService.removeByEmailIds(emailIds);
		// 删除语句也按 95 分批：成对删除展开后 id 数可能翻倍，单条 inArray 超 100 个参数会报 too many SQL variables
		for (let i = 0; i < emailIds.length; i += 95) {
			await db().delete(email).where(inArray(email.emailId, emailIds.slice(i, i + 95))).run();
		}
		return emailIds;
	},

	// 清理用户邮件。
	async physicsDeleteUserIds(userIds: number[]): Promise<void> {
		await attService.removeByUserIds(userIds);
		await db().delete(email).where(inArray(email.userId, userIds)).run();
	},

	// 同步投递状态。
	updateEmailStatus(params: EmailStatusDto): Promise<Email | undefined> {
		const { status, resendEmailId, message } = params;
		return db().update(email).set({
			status: status,
			message: message
		}).where(eq(email.resendEmailId, resendEmailId)).returning().get();
	},

	// 用户管理页计数（fork 口径：正常数排除垃圾，回收站数单独传 TRASH；
	// 上游原口径正常数包含回收站，与 fork 用户页分列展示不一致，故用 fork 版）
	userEmailCountQuery(userIds: number[], type: number, del: number = isDel.NORMAL): RunnableQuery<UserCountRow[], 'sqlite'> {
		return db()
			.select({
				userId: email.userId,
				count: count(email.emailId)
			})
			.from(email)
			.where(and(
				inArray(email.userId, userIds),
				eq(email.type, type),
				eq(email.isDel, del),
				// 正常计数排除垃圾；回收站计数不过滤（已删的垃圾也算在回收站里）
				del === isDel.NORMAL ? eq(email.isSpam, 0) : undefined,
				))
			.groupBy(email.userId);
	},

	// 查询管理端邮件列表。
	// fork 口径：计数不带游标单独查（不用上游「总数减保存中」捷径，fork 计数还排除垃圾并去重）；
	// 行带回形针/图片标识与副本数 pairCount；翻页只查列表，第一页同批查总数与最新邮件。
	async allList(params: ForkAllEmailListDto): Promise<EmailListVo<ForkAdminEmailRow>> {

		const { emailId, size, userEmail, timeSort, text, searchType } = params;
		const filters = this.allEmailListFilters(params);
		const countFilters = this.allEmailListFilters({ ...params, withCursor: false });
		const searchUser = Boolean(text?.trim() && searchType === 'user');

		const listWhere = and(...filters);
		const countWhere = and(...countFilters);
		const query = db().select({
			...allEmailListRow,
			accountId: email.accountId,
			isSpam: email.isSpam,
			trashTime: email.trashTime,
			// 列表回形针标识：只算真正附件（type=ATT），正文内嵌图不算
			hasAttachment: hasAttachmentSql(),
			// 列表图片标识：正文有内嵌图（type=EMBED）时显示；正文引用了站内存放的图片也算（补历史漏记的内嵌图记录）
			hasInlineImage: hasInlineImageSql(),
			// 同一批发送的副本数（发件份 + 收件份）：>1 时列表显示副本标志
			pairCount: pairCountSql()
		})
			.from(email)
			.leftJoin(user, eq(email.userId, user.userId))
			.where(listWhere)
			.orderBy(timeSort === timeSortConst.ASC ? asc(email.emailId) : desc(email.emailId))
			.limit(size);

		// count 不搜用户时无需 join user
		const totalQuery = userEmail || searchUser
			? db().select({ total: count() })
				.from(email)
				.leftJoin(user, eq(email.userId, user.userId))
				.where(countWhere)
			: db().select({ total: count() })
				.from(email)
				.where(countWhere);

		if (emailId) {
			const list = await query.all();
			await this.fillMissingSummaries(list);
			return { list };
		}

		const latestEmailQuery = db().select(latestEmailRow).from(email)
			.where(eq(email.type, emailConst.type.RECEIVE))
			.orderBy(desc(email.emailId)).limit(1);

		const [list, [totalRow], [latestEmail]] = await db().batch([query, totalQuery, latestEmailQuery]);
		await this.fillMissingSummaries(list);
		return {
			list,
			total: totalRow.total,
			latestEmail: latestEmail ?? { emailId: 0, accountId: 0, userId: 0 }
		};
	},

	// 管理区下钻第一级：用户列表，带邮箱数/邮件数/附件数（口径与全部邮件、全部附件列表一致：
	// 邮件不含垃圾与保存中，附件只算真正附件且所属邮件未删）。注销用户也列出（isDel 标记），
	// 他们的邮件还在站里，管理员仍要能进去看。
	async adminUsers() {
		const users = await db().select({
			userId: user.userId,
			email: user.email,
			type: user.type,
			status: user.status,
			isDel: user.isDel,
			roleName: role.name,
		}).from(user).leftJoin(role, eq(user.type, role.roleId)).orderBy(asc(user.userId)).all();
		const [accountCounts, emailCounts, attCounts, receiveCounts, sendCounts, unreadCounts, lastEmails, attSizes] = await db().batch([
			db().select({ userId: account.userId, total: count() }).from(account)
				.where(eq(account.isDel, isDel.NORMAL)).groupBy(account.userId),
			db().select({ userId: email.userId, total: count() }).from(email)
				.where(and(eq(email.isDel, isDel.NORMAL), eq(email.isSpam, 0), this.sendPairDedupCondition()))
				.groupBy(email.userId),
			db().select({ userId: att.userId, total: count() }).from(att)
				.innerJoin(email, eq(att.emailId, email.emailId))
				.where(and(eq(att.type, attConst.type.ATT), eq(email.isDel, isDel.NORMAL)))
				.groupBy(att.userId),
			// 收件/发件分开计数，口径与用户列表页一致（不去重）
			db().select({ userId: email.userId, total: count() }).from(email)
				.where(and(eq(email.type, emailConst.type.RECEIVE), eq(email.isDel, isDel.NORMAL), eq(email.isSpam, 0)))
				.groupBy(email.userId),
			db().select({ userId: email.userId, total: count() }).from(email)
				.where(and(eq(email.type, emailConst.type.SEND), eq(email.isDel, isDel.NORMAL), eq(email.isSpam, 0)))
				.groupBy(email.userId),
			db().select({ userId: email.userId, total: count() }).from(email)
				.where(and(eq(email.type, emailConst.type.RECEIVE), eq(email.unread, emailConst.unread.UNREAD), eq(email.isDel, isDel.NORMAL), eq(email.isSpam, 0)))
				.groupBy(email.userId),
			db().select({ userId: email.userId, lastTime: max(email.createTime) }).from(email)
				.where(and(eq(email.isDel, isDel.NORMAL), eq(email.isSpam, 0)))
				.groupBy(email.userId),
			db().select({ userId: att.userId, totalSize: sum(att.size), lastTime: max(att.createTime) }).from(att)
				.innerJoin(email, eq(att.emailId, email.emailId))
				.where(and(eq(att.type, attConst.type.ATT), eq(email.isDel, isDel.NORMAL)))
				.groupBy(att.userId),
		]);
		const toMap = (rows: { userId: number; total: number }[]) => Object.fromEntries(rows.map(r => [r.userId, Number(r.total)]));
		const accMap = toMap(accountCounts), mailMap = toMap(emailCounts), attMap = toMap(attCounts);
		const receiveMap = toMap(receiveCounts), sendMap = toMap(sendCounts), unreadMap = toMap(unreadCounts);
		const lastMailMap: Record<number, string | null> = Object.fromEntries(lastEmails.map(r => [r.userId, r.lastTime]));
		const attSizeMap: Record<number, { size: number; lastTime: string | null }> = Object.fromEntries(attSizes.map(r => [r.userId, { size: Number(r.totalSize) || 0, lastTime: r.lastTime }]));
		return users.map(u => ({
			...u,
			accountCount: accMap[u.userId] || 0,
			emailCount: mailMap[u.userId] || 0,
			attCount: attMap[u.userId] || 0,
			receiveCount: receiveMap[u.userId] || 0,
			sendCount: sendMap[u.userId] || 0,
			unreadCount: unreadMap[u.userId] || 0,
			lastEmailTime: lastMailMap[u.userId] || null,
			attTotalSize: attSizeMap[u.userId]?.size || 0,
			lastAttTime: attSizeMap[u.userId]?.lastTime || null,
		}));
	},

	// 管理区下钻第二级：某用户的邮箱列表（主邮箱排最前），带邮件数/未读数/附件数
	async adminAccounts(userId: number) {
		userId = Number(userId);
		const userRow = await db().select({ email: user.email }).from(user)
			.where(eq(user.userId, userId)).get();
		// userId=0 是「全部」层级：列全站所有邮箱
		const allUsers = !userId;
		const accounts = await db().select({
			accountId: account.accountId,
			email: account.email,
			name: account.name,
			sort: account.sort,
		}).from(account)
			.where(and(allUsers ? undefined : eq(account.userId, userId), eq(account.isDel, isDel.NORMAL)))
			.orderBy(asc(account.sort), asc(account.accountId)).all();
		const [emailCounts, unreadCounts, attCounts] = await db().batch([
			db().select({ accountId: email.accountId, total: count() }).from(email)
				.where(and(allUsers ? undefined : eq(email.userId, userId), eq(email.isDel, isDel.NORMAL), eq(email.isSpam, 0), this.sendPairDedupCondition()))
				.groupBy(email.accountId),
			db().select({ accountId: email.accountId, total: count() }).from(email)
				.where(and(allUsers ? undefined : eq(email.userId, userId), eq(email.type, emailConst.type.RECEIVE), eq(email.unread, emailConst.unread.UNREAD), eq(email.isDel, isDel.NORMAL), eq(email.isSpam, 0)))
				.groupBy(email.accountId),
			db().select({ accountId: att.accountId, total: count() }).from(att)
				.innerJoin(email, eq(att.emailId, email.emailId))
				.where(and(allUsers ? undefined : eq(att.userId, userId), eq(att.type, attConst.type.ATT), eq(email.isDel, isDel.NORMAL)))
				.groupBy(att.accountId),
		]);
		const toMap = (rows: { accountId: number; total: number }[]) => Object.fromEntries(rows.map(r => [r.accountId, Number(r.total)]));
		const mailMap = toMap(emailCounts), unreadMap = toMap(unreadCounts), attMap = toMap(attCounts);
		const list = accounts.map(a => ({
			...a,
			isPrimary: !!userRow && a.email.toLowerCase() === userRow.email.toLowerCase(),
			emailCount: mailMap[a.accountId] || 0,
			unreadCount: unreadMap[a.accountId] || 0,
			attCount: attMap[a.accountId] || 0,
		}));
		list.sort((x, y) => (Number(y.isPrimary) - Number(x.isPrimary)) || (x.sort - y.sort) || (x.accountId - y.accountId));
		return list;
	},

	// 增量拉取管理端邮件。
	async allEmailLatest(params: AllEmailLatestDto): Promise<ForkAdminEmailRow[]> {

		const { emailId } = params;

		let list = await db().select({
			...allEmailListRow,
			accountId: email.accountId,
			isSpam: email.isSpam,
			trashTime: email.trashTime,
			hasAttachment: hasAttachmentSql(),
			hasInlineImage: hasInlineImageSql(),
			// 同一批发送的副本数（发件份 + 收件份）：>1 时列表显示副本标志
			pairCount: pairCountSql()
		}).from(email)
			.leftJoin(user, eq(email.userId, user.userId))
			.where(
				and(
					gt(email.emailId, emailId),
					eq(email.type, emailConst.type.RECEIVE)
				))
			.orderBy(desc(email.emailId))
			.limit(50);

		await this.fillMissingSummaries(list);
		return list;
	},

	// 管理员恢复账号数据时只恢复逻辑删除的邮件，用户移入回收站的邮件仍由用户处理。
	async restoreByUserId(userId: number): Promise<void> {
		await db().update(email).set({ isDel: isDel.NORMAL })
			.where(and(eq(email.userId, userId), eq(email.isDel, isDel.DELETE))).run();
	},

	// 回收站过期自动清理（上游 d2c2913，is_del=2 回收站语义）：在回收站里
	// 超过保留天数（按 trash_time 算，不按创建时间）的邮件彻底删除，附件/星标由
	// physicsDelete 连带清。trash_time 为空的历史回收站邮件不清理（不知道何时移入，
	// 不能按创建时间猜）。保留天数默认 30，设 0 关闭。
	// fork 口径：过期一律物理删除，不看 syncDelete（第二参数仅为兼容上游调用保留，不再使用）。
	async cleanTrash(days: number, _syncDelete?: number): Promise<void> {
		if (!Number.isSafeInteger(days) || days <= 0) {
			return;
		}
		const cutoff = dayjs().subtract(days, 'day').format('YYYY-MM-DD HH:mm:ss');
		const batchSize = 95;
		while (true) {
			const rows = await db()
				.select({ emailId: email.emailId })
				.from(email)
				.where(and(
					eq(email.isDel, emailConst.TRASH),
					lt(email.trashTime, cutoff),
				))
				.limit(batchSize)
				.all();
			if (!rows.length) {
				break;
			}
			// 删前原子认领：把 trash_time 清空且仍满足过期条件才算认领成功，
			// 刚被恢复的邮件（is_del 已变 0）不会被这一批误删
			const claimed = await db().update(email)
				.set({ trashTime: null })
				.where(and(
					eq(email.isDel, emailConst.TRASH),
					lt(email.trashTime, cutoff),
					inArray(email.emailId, rows.map(row => row.emailId)),
				))
				.returning({ emailId: email.emailId }).all();
			if (claimed.length) {
				await this.physicsDelete({ emailIds: claimed.map(row => row.emailId) });
			}
			if (rows.length < batchSize) {
				break;
			}
		}
	},

	// 执行自动清理规则。
	async autoClean(): Promise<void> {
		const { autoCleanDays, autoCleanExclude, trashCleanDays } = forkSettingService.autoCleanConfig(await forkSettingService.query());
		// 回收站清理失败不能拦住后面的全局清理，只记日志，下小时再清
		try {
			await this.cleanTrash(trashCleanDays);
		} catch (e) {
			console.error('Scheduled cleanTrash failed', e);
		}
		const days = Number(autoCleanDays);

		if (!days || days <= 0) {
			return;
		}

		const cutoff = dayjs().subtract(days, 'day').format('YYYY-MM-DD HH:mm:ss');
		const excludeEmails = String(autoCleanExclude || '')
			.split(/[,，]/)
			.map(item => item.trim())
			.filter(Boolean);

		let excludeUserIds: number[] = [];
		if (excludeEmails.length) {
			const rows = await db()
				.select({ userId: user.userId })
				.from(user)
				.where(sql`${user.email} COLLATE NOCASE IN (${sql.join(excludeEmails.map(email => sql`${email}`), sql`, `)})`)
				.all();
			excludeUserIds = rows.map(row => row.userId);
		}

		const batchSize = 95;

		while (true) {
			// 按创建时间清理会误删刚移入回收站的旧邮件，回收站邮件跳过（上游 ee8bc4b；
			// 回收站过期清理由 trash_time 单独管，见 cleanTrash）
			const conditions: (SQL | undefined)[] = [lt(email.createTime, cutoff), ne(email.isDel, emailConst.TRASH)];
			if (excludeUserIds.length) {
				conditions.push(notInArray(email.userId, excludeUserIds));
			}

			const rows = await db()
				.select({ emailId: email.emailId })
				.from(email)
				.where(and(...conditions))
				.limit(batchSize)
				.all();

			if (!rows.length) {
				break;
			}

			const emailIds = rows.map(row => row.emailId);
			await this.physicsDelete({ emailIds });

			if (rows.length < batchSize) {
				break;
			}
		}
	},

	// 垃圾箱自动清理（跟 Gmail 一样）：垃圾箱里超过 30 天的邮件彻底删除；定时任务每小时跑一次
	async cleanSpam(): Promise<void> {
		const cutoff = dayjs().subtract(30, 'day').format('YYYY-MM-DD HH:mm:ss');
		const batchSize = 95;
		while (true) {
			const rows = await db()
				.select({ emailId: email.emailId })
				.from(email)
				.where(and(
					eq(email.isSpam, 1),
					eq(email.isDel, isDel.NORMAL),
					lt(email.createTime, cutoff),
				))
				.limit(batchSize)
				.all();
			if (!rows.length) {
				break;
			}
			await this.physicsDelete({ emailIds: rows.map(row => row.emailId) });
			if (rows.length < batchSize) {
				break;
			}
		}
	},

	// 按筛选条件批量删除。返回删掉的邮件行（fork 删除通知要用），无条件/无命中返回空数组。
	async batchDelete(params: EmailBatchDeleteDto): Promise<DeletedEmailRow[]> {
		const { sendName, sendEmail, toEmail, subject, startTime, endTime, type } = params;

		const right = type === 'left' || type === 'include';
		const left = type === 'include';

		const conditions: SQL[] = [];

		if (sendName) {
			conditions.push(like(email.name, `${left ? '%' : ''}${sendName}${right ? '%' : ''}`));
		}

		if (subject) {
			conditions.push(like(email.subject, `${left ? '%' : ''}${subject}${right ? '%' : ''}`));
		}

		if (sendEmail) {
			conditions.push(like(email.sendEmail, `${left ? '%' : ''}${sendEmail}${right ? '%' : ''}`));
		}

		if (toEmail) {
			conditions.push(like(email.toEmail, `${left ? '%' : ''}${toEmail}${right ? '%' : ''}`));
		}

		if (startTime && endTime) {
			conditions.push(gte(email.createTime, `${startTime}`));
			conditions.push(lte(email.createTime, `${endTime}`));
		}

		if (conditions.length === 0) {
			return [];
		}

		const where = conditions.length > 1 ? and(...conditions) : conditions[0];

		// 删前先取行，供删除通知用
		const rows = await db().select({
			emailId: email.emailId,
			userId: email.userId,
			accountId: email.accountId,
			subject: email.subject,
			sendEmail: email.sendEmail,
			name: email.name,
			type: email.type,
			createTime: email.createTime,
		}).from(email).where(where).all();

		const emailIds = rows.map(row => row.emailId);

		if (emailIds.length === 0) {
			return [];
		}

		await attService.removeByEmailIds(emailIds);

		await db().delete(email).where(where).run();

		return rows;
	},

	// 清理指定账号邮件。
	async physicsDeleteByAccountId(accountId: number): Promise<void> {
		await attService.removeByAccountId(accountId);
		await db().delete(email).where(eq(email.accountId, accountId)).run();
	},

	// 标已读/未读：unread 参数传 UNREAD 时标未读，其余标已读（上游 d9749ce 的统一接口；
	// fork 原有 /email/unread 端点保留，两条路都通）。只改自己的邮件，批量按 95 分批
	async read(params: EmailReadDto, userId: number): Promise<void> {
		const { emailIds } = params;
		const unread = params.unread === emailConst.unread.UNREAD ? emailConst.unread.UNREAD : emailConst.unread.READ;
		await this.setUnread(emailIds, unread, userId);
	},

	// 标为未读：read() 的镜像操作，只改自己的邮件
	async unread(params: EmailIdsDto, userId: number): Promise<void> {
		await this.setUnread(params.emailIds, emailConst.unread.UNREAD, userId);
	},

	async setUnread(emailIds: number[], unread: number, userId: number): Promise<void> {
		const ids = emailIds.map(Number).filter(Number.isFinite);
		for (let i = 0; i < ids.length; i += 95) {
			await db().update(email).set({ unread })
				.where(and(eq(email.userId, userId), eq(email.type, emailConst.type.RECEIVE), inArray(email.emailId, ids.slice(i, i + 95)))).run();
		}
	},

	// 把当前用户和预期的原状态一起写入更新条件，避免重复请求覆盖已完成的操作。
	userMailFilter(userId: number, emailIds: EmailIdsDto['emailIds'], state: number): SQL {
		const filter = and(eq(email.userId, userId), eq(email.isDel, state), inArray(email.emailId, emailIds));
		if (!filter) {
			throw new BizError(t('mailNotFound'));
		}
		return filter;
	},

	// NULL 表示尚未处理，空字符串表示已处理但没有可显示的内容。
	async fillMissingSummaries(list: InferRow<typeof emailListRow>[]): Promise<void> {
		const missing = list.filter(item => item.summary === null);
		if (!missing.length) return;

		const ids = [...new Set(missing.map(item => item.emailId))];
		const summaries = new Map<number, string>();
		const updates: BatchItem<'sqlite'>[] = [];
		// 限制单次正文读取量。并发请求已回填的行直接复用摘要。
		const batchSize = 10;
		for (let i = 0; i < ids.length; i += batchSize) {
			const rows = await db().select({
				emailId: email.emailId,
				summary: email.summary,
				text: sql<string>`CASE WHEN ${email.summary} IS NULL THEN ${email.text} END`,
				content: sql<string>`CASE WHEN ${email.summary} IS NULL THEN ${email.content} END`
			}).from(email).where(inArray(email.emailId, ids.slice(i, i + batchSize)));

			for (const row of rows) {
				const summary = row.summary ?? this.toListText(row);
				summaries.set(row.emailId, summary);
				if (row.summary === null) {
					updates.push(db().update(email).set({ summary })
						.where(and(eq(email.emailId, row.emailId), isNull(email.summary))));
				}
			}
		}
		for (const item of missing) item.summary = summaries.get(item.emailId) ?? '';
		if (!updates.length) return;

		// 当前列表直接使用生成的摘要，后台一次性回写。失败的记录在下次读取时重试。
		await waitUntil(db().batch([updates[0], ...updates.slice(1)]), error => {
			console.error('Failed to save email summaries', error.message);
		});
	}
};

function escapeHtml(s: unknown): string {
	return String(s ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

// D1 存的时间是 UTC，转北京时间显示
function toCST(s: string | null | undefined): string {
	if (!s) return '';
	const d = new Date(String(s).replace(' ', 'T') + 'Z');
	if (isNaN(d.getTime())) return String(s);
	return new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

function nowCST(): string {
	return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

function buildForwardFailNotice(address: string, rows: Email[], error: unknown, verifyAction: string | null): { subject: string; html: string; text: string } {
	const list = (rows || []).slice(0, 5);
	const more = (rows || []).length - list.length;
	const errText = String((error as { message?: string })?.message || error || '未知错误').slice(0, 200);
	const subject = (rows || []).length <= 1
		? `转发失败提醒：《${list[0]?.subject || '(无主题)'}》`
		: `转发失败提醒：${rows.length} 封邮件转发失败`;
	const lines = list.map(row =>
		`<li>《${escapeHtml(row.subject || '(无主题)')}》——发件人 ${escapeHtml(row.sendEmail || '')}，收件人 ${escapeHtml(row.toEmail || '')}，${toCST(row.createTime)}</li>`);
	const textLines = list.map(row =>
		`· 《${row.subject || '(无主题)'}》——发件人 ${row.sendEmail || ''}，收件人 ${row.toEmail || ''}，${toCST(row.createTime)}`);
	const moreHtml = more > 0 ? `<p>另有 ${more} 封未列出。</p>` : '';
	const moreText = more > 0 ? `\n另有 ${more} 封未列出。` : '';
	// 目标未验证时的验证指引，按自动添加的结果换文案
	let verifyText = '';
	if (verifyAction === 'added') {
		verifyText = `这个转发目标地址还没在 Cloudflare 里验证过，已经自动把它加进去了，验证邮件已发到这个邮箱，点了链接之后就能转发了。`;
	} else if (verifyAction === 'exists') {
		verifyText = `这个转发目标地址已经加到 Cloudflare 了，验证邮件发到这个邮箱了，请去收件箱（也看看垃圾邮件）里点验证链接，点了之后就能转发了。`;
	} else if (verifyAction === 'verified') {
		verifyText = `这个转发目标地址已经验证通过了，下次来信就能正常转发了。`;
	} else if (verifyAction === 'manual') {
		verifyText = `这个转发目标地址还没在 Cloudflare 里验证过，所以转不出去。请去 Cloudflare 后台的 Email Routing → 目标地址里加上 ${address}，Cloudflare 会往这个邮箱发一封验证邮件，点了链接之后就能转发了。`;
	}
	const verifyHtml = verifyText ? `<p>${escapeHtml(verifyText)}</p>` : '';
	const verifyPlain = verifyText ? `\n\n${verifyText}` : '';
	const now = nowCST();
	return {
		subject,
		html: `<p>以下邮件转发到 ${escapeHtml(address)} 失败：</p><ul>${lines.join('')}</ul>${moreHtml}<p>失败原因：${escapeHtml(errText)}</p>${verifyHtml}<p>失败时间：${now}</p><p>邮件本身还在站内收件箱，没有丢失；请检查转发设置或目标邮箱。同一地址 30 分钟内只提醒一次。</p>`,
		text: `以下邮件转发到 ${address} 失败：\n${textLines.join('\n')}${moreText}\n\n失败原因：${errText}${verifyPlain}\n\n失败时间：${now}\n\n邮件本身还在站内收件箱，没有丢失；请检查转发设置或目标邮箱。同一地址 30 分钟内只提醒一次。`
	};
}

export default emailService;
