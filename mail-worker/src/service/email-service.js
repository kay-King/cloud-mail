import orm from '../entity/orm';
import email from '../entity/email';
import { emailListColumns } from '../lib/email-list-columns';
import { attConst, emailConst, isDel, settingConst } from '../const/entity-const';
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
import starService from './star-service';
import dayjs from 'dayjs';
import kvConst from '../const/kv-const';
import { t } from '../i18n/i18n'
import domainUtils from '../utils/domain-uitls';
import account from "../entity/account";
import { role } from '../entity/role';
import { att } from '../entity/att';
import telegramService from './telegram-service';
import webhookService from './webhook-service';
import { notifyMailWsFromContext } from '../websocket/notify';
import forwardMime from '../utils/forward-mime';
import { matchesForwardRule } from '../utils/forward-rule';
import verifyUtils from '../utils/verify-utils';
import proxyService from './proxy-service';

// LIKE 转义：用户输入里的 \ % _ 在 LIKE 里是通配符/转义符，不转义会扩大匹配
// （搜 100% 会匹配所有含 100 的主题）；配合各 LIKE 子句的 ESCAPE '\' 使用
const escapeLike = (value) => String(value).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
const EMAIL_LIST_TEXT_LEN = 200;

const emailService = {

	toListText(item) {
		const raw = emailUtils.htmlToListText(item.content) || emailUtils.formatText(item.text);
		return raw.replace(/\s+/g, ' ').trim().slice(0, EMAIL_LIST_TEXT_LEN);
	},

	// NULL 表示尚未处理，空字符串表示已处理但没有可显示的内容。
	async fillMissingSummaries(c, list) {
		const missing = list.filter(item => item.summary === null);
		if (!missing.length) return;

		const db = orm(c);
		const ids = [...new Set(missing.map(item => item.emailId))];
		const summaries = new Map();
		const updates = [];
		// 限制单次正文读取量。并发请求已回填的行直接复用摘要。
		const batchSize = 10;
		for (let i = 0; i < ids.length; i += batchSize) {
			const rows = await db.select({
				emailId: email.emailId,
				summary: email.summary,
				text: sql`CASE WHEN ${email.summary} IS NULL THEN ${email.text} END`,
				content: sql`CASE WHEN ${email.summary} IS NULL THEN ${email.content} END`
			}).from(email).where(inArray(email.emailId, ids.slice(i, i + batchSize)));

			for (const row of rows) {
				const summary = row.summary ?? this.toListText(row);
				summaries.set(row.emailId, summary);
				if (row.summary === null) {
					updates.push(db.update(email).set({ summary })
						.where(and(eq(email.emailId, row.emailId), isNull(email.summary))));
				}
			}
		}
		for (const item of missing) item.summary = summaries.get(item.emailId) ?? '';
		if (!updates.length) return;

		// 当前列表直接使用生成的摘要，后台一次性回写。失败的记录在下次读取时重试。
		let ctx;
		try {
			ctx = c.executionCtx;
		} catch {
			// 非 Worker 环境下 Hono 可能没有执行上下文。
		}
		if (!ctx?.waitUntil) {
			await db.batch(updates);
			return;
		}
		ctx.waitUntil(db.batch(updates).catch(error => {
			console.error('Failed to save email summaries', error.message);
		}));
	},

	async list(c, params, userId) {

		let {
			emailId,
			type,
			accountId,
			size,
			timeSort,
			allReceive,
			text,
			searchType,
			startDate,
			endDate,
			del,
			spam,
			folderId,
		} = params;

		size = Number(size);
		type = Number(type);
		emailId = Number(emailId) || 0;
		timeSort = Number(timeSort);
		accountId = Number(accountId);
		allReceive = Number(allReceive);
		// del=1 时只查已删除的邮件（回收站用）
		del = Number(del) === 1;
		// spam=1 时只查垃圾邮件（垃圾箱用）；其余视图默认排除垃圾
		spam = Number(spam) === 1;
		// folderId：文件夹视图传具体 id；没传时收件箱语义默认 0（只看没进文件夹的），
		// 回收站（del=1）与垃圾箱（spam=1）不按文件夹过滤
		folderId = Number(folderId);
		if (isNaN(folderId) && !del && !spam) {
			folderId = 0;
		}

		if (isNaN(type)) {
			type = 0;
		}

		if (isNaN(accountId)) {
			throw new BizError(t('emptyAccountId'));
		}

		if (isNaN(size)) {
			size = 10;
		}

		if (size > 50) {
			size = 50;
		}

		if (isNaN(allReceive)) {
			let accountRow = await accountService.selectById(c, accountId);
			allReceive = accountRow.allReceive;
		}

		const filters = this.emailListFilters({
			userId,
			accountId,
			type,
			allReceive,
			emailId,
			timeSort,
			text,
			searchType,
			startDate,
			endDate,
			del,
			spam,
			folderId,
		});
		const countFilters = this.emailListFilters({
			userId,
			accountId,
			type,
			allReceive,
			withCursor: false,
			text,
			searchType,
			startDate,
			endDate,
			del,
			spam,
			folderId,
		});

		const query = orm(c)
			.select({
				...emailListColumns,
				starId: star.starId,
				// 列表回形针标识：只算真正附件（type=ATT），正文内嵌图不算
				hasAttachment: sql`EXISTS (SELECT 1 FROM ${att} WHERE ${att.emailId} = ${email.emailId} AND ${att.type} = ${attConst.type.ATT})`.as('hasAttachment'),
				// 列表图片标识：正文有内嵌图（type=EMBED）时显示。不再 OR 正文 LIKE '%attachments/%'
				// 补历史漏记——那要逐行读 content 大字段，正是上游 6df07b0 要省掉的开销
				hasInlineImage: sql`EXISTS (SELECT 1 FROM ${att} WHERE ${att.emailId} = ${email.emailId} AND ${att.type} = ${attConst.type.EMBED})`.as('hasInlineImage')
			})
			.from(email)
			.leftJoin(
				star,
				and(
					eq(star.emailId, email.emailId),
					eq(star.userId, userId)
				)
			)
			.innerJoin(
				account,
				eq(account.accountId, email.accountId)
			)
			.where(and(...filters));

		if (timeSort) {
			query.orderBy(asc(email.emailId));
		} else {
			query.orderBy(desc(email.emailId));
		}

		// 翻页（带游标）只查列表，不再每页都数总数和查最新邮件（上游 1173099）；
		// 第一页把列表/总数/最新邮件同批查询。计数口径不变（countFilters 与列表同过滤）。
		const db = orm(c);
		const listQuery = query.limit(size);
		if (emailId) {
			const rows = await listQuery.all();
			await this.fillMissingSummaries(c, rows);
			return { list: rows.map(item => ({ ...item, isStar: item.starId != null ? 1 : 0 })) };
		}

		const totalQuery = db.select({ total: count() }).from(email)
			.innerJoin(account, eq(account.accountId, email.accountId))
			.where(and(...countFilters));

		const latestEmailQuery = db.select({
			emailId: email.emailId,
			accountId: email.accountId,
			userId: email.userId,
		}).from(email).where(
			and(
				eq(email.userId, userId),
				eq(email.type, type),
				eq(email.isDel, isDel.NORMAL),
				Number.isFinite(folderId) ? eq(email.folderId, folderId) : undefined,
				allReceive ? undefined : eq(email.accountId, accountId)
			))
			.orderBy(desc(email.emailId)).limit(1);

		const [rows, [totalRow], [latestEmail]] = await db.batch([listQuery, totalQuery, latestEmailQuery]);
		await this.fillMissingSummaries(c, rows);

		const list = rows.map(item => ({
			...item,
			isStar: item.starId != null ? 1 : 0
		}));

		return {
			list,
			total: totalRow.total,
			latestEmail: latestEmail ?? { emailId: 0, accountId, userId }
		};
	},

	// 取单封邮件的完整内容（含附件列表），供全部附件页点主题跳详情用
	async info(c, params, userId) {
		const emailId = Number(params.emailId);
		if (!emailId) {
			throw new BizError('邮件不存在', 404);
		}
		const row = await orm(c).select({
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

		row.isStar = row.starId != null ? 1 : 0;
		row.attList = await attService.selectByEmailIds(c, [emailId]);
		return row;
	},

	// 个人详情限制邮件归属和可见状态，管理端由 all-email:query 权限独立授权。
	// 回收站 is_del=2（emailConst.TRASH），详情要能打开回收站邮件，故 NORMAL/TRASH 都放行；墓碑 1 不放行。
	async detail(c, id, { userId, admin = false }) {
		const emailId = Number(id);
		if (!Number.isSafeInteger(emailId) || emailId <= 0) throw new BizError(t('mailNotFound'), 404);
		const db = orm(c);
		const match = eq(email.emailId, emailId);
		const item = admin
			? await db.select().from(email).where(match).get()
			: await db.select(getTableColumns(email)).from(email)
				.innerJoin(account, eq(account.accountId, email.accountId))
				.where(and(match, eq(email.userId, userId), eq(account.userId, userId),
					eq(account.isDel, isDel.NORMAL), inArray(email.isDel, [isDel.NORMAL, emailConst.TRASH])))
				.get();
		if (!item) throw new BizError(t('mailNotFound'), 404);
		item.attList = await attService.selectByEmailIds(c, [emailId]);
		// 详情带副本数：个人列表不查 pairCount，详情页靠这个显示「共N份」
		const pairRow = await db.select({ n: count() }).from(email).where(and(
			eq(email.sendEmail, item.sendEmail),
			eq(email.subject, item.subject),
			eq(email.createTime, item.createTime),
			eq(email.recipient, item.recipient),
			eq(email.messageId, item.messageId)
		)).get();
		item.pairCount = pairRow?.n || 1;
		return item;
	},

	// 同一批发送的全部副本（发件份 + 各收件份）：与 pairCount 同一口径。
	// 管理端看全部；个人端只看自己账号下的副本。
	async pairs(c, id, { userId, admin = false }) {
		const emailId = Number(id);
		if (!Number.isSafeInteger(emailId) || emailId <= 0) throw new BizError(t('mailNotFound'), 404);
		const db = orm(c);
		const base = await db.select().from(email).where(eq(email.emailId, emailId)).get();
		if (!base || (!admin && base.userId !== userId)) throw new BizError(t('mailNotFound'), 404);
		const rows = await db.select({
			emailId: email.emailId, accountId: email.accountId, userId: email.userId,
			accountEmail: account.email, type: email.type, isDel: email.isDel,
			isSpam: email.isSpam, unread: email.unread, subject: email.subject,
			sendEmail: email.sendEmail, toEmail: email.toEmail, name: email.name,
			recipient: email.recipient, createTime: email.createTime, folderId: email.folderId
		}).from(email)
			.leftJoin(account, eq(account.accountId, email.accountId))
			.where(and(
				eq(email.sendEmail, base.sendEmail),
				eq(email.subject, base.subject),
				eq(email.createTime, base.createTime),
				eq(email.recipient, base.recipient),
				eq(email.messageId, base.messageId),
				admin ? undefined : eq(email.userId, userId)
			))
			.orderBy(email.type, email.emailId)
			.all();
		return rows;
	},

	// 时间范围先通过窄索引筛出 ID，避免逐行读取大字段之后的 create_time。
	createTimeCondition({ startDate, endDate, userId }) {
		if (!startDate && !endDate) return null;
		const parts = [];
		if (userId) parts.push(sql`e.user_id = ${userId}`);
		if (startDate) parts.push(sql`e.create_time >= ${startDate}`);
		if (endDate) parts.push(sql`e.create_time <= ${endDate}`);
		return sql`${email.emailId} IN (SELECT e.email_id FROM email AS e WHERE ${sql.join(parts, sql` AND `)})`;
	},

	// 两个地址分别扫描各自的索引；UNION 去重，避免同时命中时重复计数。
	// 显式指定索引，避免 D1 为 UNION 合并排序而改用表扫描。
	emailAddressCondition(pattern) {
		return sql`${email.emailId} IN (
			SELECT e.email_id FROM email AS e INDEXED BY idx_email_to_email_nocase WHERE e.to_email COLLATE NOCASE LIKE ${pattern} ESCAPE '\\'
			UNION
			SELECT e.email_id FROM email AS e INDEXED BY idx_email_send_email_nocase WHERE e.send_email COLLATE NOCASE LIKE ${pattern} ESCAPE '\\'
			UNION
			SELECT e.email_id FROM email AS e WHERE e.recipient COLLATE NOCASE LIKE ${'%"address":"' + pattern} ESCAPE '\\'
		)`;
	},

	emailListFilters({
		userId,
		accountId,
		type,
		allReceive,
		emailId,
		timeSort,
		withCursor = true,
		text,
		searchType,
		startDate,
		endDate,
		del = false,
		spam = false,
		folderId,
	}) {
		const conditions = [
			eq(email.userId, userId),
			// type=-1 表示收发都查（回收站用）
			type === -1 ? undefined : eq(email.type, type),
			eq(email.isDel, del ? emailConst.TRASH : isDel.NORMAL),
			// 回收站不过滤垃圾（已删的垃圾也要在回收站里看得到）；其余视图按 spam 查垃圾或排除垃圾
			del ? undefined : eq(email.isSpam, spam ? 1 : 0),
			// 文件夹过滤：收件箱 folderId=0，文件夹视图是具体 id；回收站/垃圾箱不传
			Number.isFinite(folderId) ? eq(email.folderId, folderId) : undefined,
			eq(account.isDel, isDel.NORMAL),
		];
		if (!allReceive) {
			conditions.push(eq(email.accountId, accountId));
		}
		if (withCursor && emailId) {
			conditions.push(timeSort ? gt(email.emailId, emailId) : lt(email.emailId, emailId));
		}

		return conditions.concat(this.mailSearchFilters({ text, searchType, startDate, endDate }, userId));
	},

	// 列表搜索过滤（文本 + 日期），星标列表复用（上游 dfe9d91）
	mailSearchFilters({ text, searchType, startDate, endDate }, userId) {
		const conditions = [];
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

		return conditions;
	},

	// 发件份去重条件：发件份有对应收件份时排除发件份（配对 key 见 allEmailListFilters 注释）
	sendPairDedupCondition() {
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

	allEmailListFilters({ emailId, name, subject, accountEmail, userEmail, accountId, type, timeSort, withCursor = true, text, searchType, startDate, endDate }) {
		const conditions = [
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
			conditions.push(timeSort ? gt(email.emailId, emailId) : lt(email.emailId, emailId));
		}

		return conditions;
	},

	async delete(c, params, userId) {
		const { emailIds } = params;
		const emailIdList = emailIds.split(',').map(Number).filter(Number.isFinite);

		// 首次删除一律 0→2 进回收站（上游状态机），同步删除设置不再绕过回收站直接
		// 物理删；彻底删除走 physicsDeleteByUser（/email/physics-delete、/email/trashDelete）。
		// 删进回收站时保留 folder_id：恢复时回原文件夹（QQ 式）；删文件夹时才清。
		// trash_time 记录移入回收站的时间（上游 ee8bc4b），只从正常状态移入时写，
		// 重复删除已在回收站的邮件不会重置移入时间
		await orm(c).update(email).set({ isDel: emailConst.TRASH, trashTime: sql`CURRENT_TIMESTAMP` }).where(
			and(
				eq(email.userId, userId),
				eq(email.isDel, isDel.NORMAL),
				inArray(email.emailId, emailIdList)))
			.run();
	},

	// 回收站恢复：只恢复自己的邮件（QQ 式）
	// folderId 不传 → 回原文件夹（原文件夹已删 → 回收件箱）；传了 → 恢复到指定文件夹（0=收件箱）
	// 发件份（type≠0）没有文件夹概念，恢复时 folder_id 始终置 0（回已发送）
	async restore(c, params, userId) {
		const { emailIds, folderId } = params;
		const emailIdList = (Array.isArray(emailIds) ? emailIds : String(emailIds).split(',')).map(Number).filter(Number.isFinite);
		if (!emailIdList.length) {
			return;
		}
		const mails = await orm(c).select({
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
		let wantFolderId = (folderId === undefined || folderId === null || folderId === '') ? null : Number(folderId);
		if (wantFolderId !== null && Number.isNaN(wantFolderId)) {
			wantFolderId = null;
		}
		let targetFolder = null;
		if (wantFolderId !== null && wantFolderId !== 0) {
			targetFolder = await orm(c).select().from(folder).where(eq(folder.folderId, wantFolderId)).get();
			if (!targetFolder) {
				throw new BizError('文件夹不存在', 404);
			}
			const accountRow = await accountService.selectById(c, targetFolder.accountId);
			if (!accountRow || accountRow.userId !== userId) {
				throw new BizError('文件夹不存在', 404);
			}
		}
		// 一键恢复时，原文件夹还在才回得去：批量查这批邮件涉及的原文件夹是否还存在（且同属一个账号）
		let existingOrigins = new Set();
		if (wantFolderId === null) {
			const originIds = [...new Set(mails.map(m => m.folderId).filter(id => id))];
			if (originIds.length) {
				const rows = await orm(c).select({ folderId: folder.folderId, accountId: folder.accountId }).from(folder)
					.where(inArray(folder.folderId, originIds)).all();
				existingOrigins = new Set(rows.map(r => r.folderId + ':' + r.accountId));
			}
		}
		// 按目标分组更新（D1 单语句绑定参数上限 100，批量恢复的 id 数有限，分组更新不超限）
		const groups = new Map();
		for (const mail of mails) {
			let target = 0;
			if (mail.type === 0) {
				if (wantFolderId !== null) {
					target = (wantFolderId === 0 || mail.accountId === targetFolder.accountId) ? wantFolderId : 0;
				} else if (mail.folderId && existingOrigins.has(mail.folderId + ':' + mail.accountId)) {
					target = mail.folderId;
				}
			}
			if (!groups.has(target)) groups.set(target, []);
			groups.get(target).push(mail.emailId);
		}
		for (const [target, ids] of groups) {
			await orm(c).update(email).set({ isDel: isDel.NORMAL, folderId: target, trashTime: null }).where(
				and(eq(email.isDel, emailConst.TRASH), inArray(email.emailId, ids))
			).run();
		}
	},

	// 标记为垃圾：只标记自己的邮件
	async markSpam(c, params, userId) {
		const { emailIds } = params;
		const emailIdList = (Array.isArray(emailIds) ? emailIds : String(emailIds).split(',')).map(Number);
		await orm(c).update(email).set({ isSpam: 1 }).where(
			and(
				eq(email.userId, userId),
				eq(email.type, emailConst.type.RECEIVE),
				inArray(email.emailId, emailIdList))
		).run();
	},

	// 不是垃圾，移回收件箱：只处理自己的邮件
	async unmarkSpam(c, params, userId) {
		const { emailIds } = params;
		const emailIdList = (Array.isArray(emailIds) ? emailIds : String(emailIds).split(',')).map(Number);
		await orm(c).update(email).set({ isSpam: 0 }).where(
			and(
				eq(email.userId, userId),
				inArray(email.emailId, emailIdList))
		).run();
	},

	// 清空垃圾箱：彻底删除当前用户当前邮箱里的全部垃圾邮件（附件按去重规则连带删除）
	async clearSpam(c, params, userId) {
		let { accountId, allReceive } = params;
		accountId = Number(accountId);
		allReceive = Number(allReceive);
		if (isNaN(allReceive)) {
			const accountRow = await accountService.selectById(c, accountId);
			allReceive = accountRow?.allReceive || 0;
		}
		const batchSize = 95;
		while (true) {
			const rows = await orm(c)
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
			await this.physicsDelete(c, { emailIds: rows.map(row => row.emailId).join(',') });
			if (rows.length < batchSize) {
				break;
			}
		}
	},

	// 回收站彻底删除：只删自己的、且真在回收站里的邮件（上游 ee8bc4b 的状态过滤，
	// 正常邮件误调此接口不会被物理删除），附件按去重规则连带删除
	async physicsDeleteByUser(c, params, userId) {
		const { emailIds } = params;
		const emailIdList = emailIds.split(',').map(Number).filter(Number.isFinite);
		const owned = await orm(c).select({ emailId: email.emailId }).from(email)
			.where(and(eq(email.userId, userId), eq(email.isDel, emailConst.TRASH), inArray(email.emailId, emailIdList)))
			.all();
		const ownedIds = owned.map(row => row.emailId);
		if (ownedIds.length) {
			await this.physicsDelete(c, { emailIds: ownedIds.join(',') });
		}
	},

	async receive(c, params, attachments, r2domain) {
		if (attachments.length) await attService.prepareAttachments(attachments);

		const cidAttList = attachments.filter(item => item.contentId);
		params.content = this.imgReplace(params.content, cidAttList, r2domain);
		const emailRow = await this.insertEmailWithAttachments(c, params, attachments);
		if (attachments.length) await attService.uploadAttachments(c, attachments, emailRow.emailId);
		return emailRow;
	},

	async insertEmailWithAttachments(c, params, attachments) {
		const db = orm(c);
		const insertEmail = db.insert(email).values({ ...params, summary: this.toListText(params) }).returning();
		const sent = params.type === emailConst.type.SEND;
		if (!attachments.length) {
			const row = await insertEmail.get();
			if (sent) row.attList = [];
			return row;
		}

		// 本批次只插入一封自增主键的邮件，事务内不会穿插其他邮件写入。
		const insertedEmail = db.select({ emailId: email.emailId }).from(email)
			.orderBy(desc(email.emailId)).limit(1);
		const emailId = sql`${insertedEmail}`;
		const statements = [insertEmail];
		// D1 每条 SQL 最多绑定 100 个参数，分组插入但只提交一次。
		const batchSize = 6;
		for (let i = 0; i < attachments.length; i += batchSize) {
			const rows = attachments.slice(i, i + batchSize).map(item => ({
				...item, emailId, userId: params.userId, accountId: params.accountId
			}));
			const insert = db.insert(att).values(rows);
			statements.push(sent ? insert.returning() : insert);
		}
		const [[emailRow], ...groups] = await db.batch(statements);
		if (sent) emailRow.attList = groups.flat().filter(item => item.type === attConst.type.ATT);
		return emailRow;
	},

	normalizeAddressList(value) {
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
	async send(c, params, userId) {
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

		const setting = await settingService.query(c);
		const { resendTokens, sendkitTokens, brevoTokens, r2Domain, send, domainList } = setting;
		// Mailjet 是账号级一对密钥（各域名共用），不是按域名 token 表
		const mailjetConfig = settingService.mailjetConfig(setting);

		// 引用正文里的 /proxy?url= 还原成原始外链再发。
		content = proxyService.restoreHtml(content);
		let { imageDataList, html } = await attService.toImageUrlHtml(c, content);

		//判断是否关闭发件功能
		if (send === settingConst.send.CLOSE) {
			throw new BizError(t('disabledSend'), 403);
		}

		const userRow = await userService.selectById(c, userId);
		const roleRow = await roleService.selectById(c, userRow.type);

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

		if (c.env.admin !== userRow.email) {

			//发件被禁用
			if (roleRow.sendType === 'ban') {
				throw new BizError(t('bannedSend'), 403);
			}

			//发件被禁用
			if (roleRow.sendType === 'internal' && !allInternal) {
				throw new BizError(t('onlyInternalSend'), 403);
			}

		}

		//如果不是管理员，权限设置了发送次数
		if (c.env.admin !== userRow.email && roleRow.sendCount) {

			if (userRow.sendCount >= roleRow.sendCount) {
				if (roleRow.sendType === 'day') throw new BizError(t('daySendLimit'), 403);
				if (roleRow.sendType === 'count') throw new BizError(t('totalSendLimit'), 403);
			}

			if (userRow.sendCount + quotaCount > roleRow.sendCount) {
				if (roleRow.sendType === 'day') throw new BizError(t('daySendLack'), 403);
				if (roleRow.sendType === 'count') throw new BizError(t('totalSendLack'), 403);
			}

		}

		const accountRow = await accountService.selectById(c, accountId);

		if (!accountRow) {
			throw new BizError(t('senderAccountNotExist'));
		}

		if (accountRow.userId !== userId) {
			throw new BizError(t('sendEmailNotCurUser'));
		}

		if (c.env.admin !== userRow.email) {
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
		const useCloudflareEmail = !!c.env.email;

		//如果接收方存在站外邮箱，又没有发信服务
		if (!useCloudflareEmail && !resendToken && !sendkitToken && !brevoToken && !hasMailjet && !allInternal) {
			throw new BizError(t('noSendProvider'));
		}

		//没有发件人名字自动截取
		if (!name) {
			name = emailUtils.getName(accountRow.email);
		}

		let emailRow = {
			messageId: null
		};

		//如果是回复邮件
		if (sendType === 'reply') {

			emailRow = await this.selectById(c, emailId);

			if (!emailRow) {
				throw new BizError(t('notExistEmailReply'));
			}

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
		const recipientNames = await this.latestSenderNames(c, [...receiveEmail, ...ccEmail, ...bccEmail]);
		const context = {
			separate, allInternal, useCloudflareEmail, resendToken, sendkitToken, brevoToken, mailjetConfig: mailjetPair, sendParams,
			skipForward: params.skipForward === true,
			saveParams: {
				accountId, userId, name, subject, text, html,
				sendEmail: accountRow.email,
				ccEmail, bccEmail, recipientNames,
				messageId: emailRow.messageId,
				sendType, useCloudflareEmail, roleRow, r2Domain,
				imageDataList, attachments
			}
		};

		// 全部站内收件人走本地投递；存在站外收件人时优先 CF，其次 Resend，再次 Sendkit，再次 Brevo，最后 Mailjet。
		// 多服务商同时配置、同时生效，设置页的服务商切换只切换看哪个的配置，不改变发送优先级。
		// 选定一家后失败就直接抛错，不会自动换下一个服务商重试。
		// 例外：发件域名在设置里指定了默认服务商时，先试指定的；一封都没发出去就失败的话，
		// 按现行顺序依次试其余可用服务商（跳过刚失败的），全部失败才报错。已有邮件发出时不重试，避免重复发送。
		const providerSenders = {
			cloudflare: () => this.sendCloudflare(c, context),
			mailjet: () => this.sendMailjet(c, context),
			resend: () => this.sendResend(c, context),
			sendkit: () => this.sendSendkit(c, context),
			brevo: () => this.sendBrevo(c, context)
		};
		const providerUsable = {
			cloudflare: useCloudflareEmail,
			mailjet: hasMailjet,
			resend: !!resendToken,
			sendkit: !!sendkitToken,
			brevo: !!brevoToken
		};
		// 现行顺序（2026-12-10 恢复原顺序：Mailjet 挪回最后；2026-12-03~12-10 曾临时把 Mailjet 排第二攒量，见工单 4357168）
		const providerOrder = ['cloudflare', 'resend', 'sendkit', 'brevo', 'mailjet'];
		const domainProvider = settingService.sendProviderConfig(setting).domainSendProvider[domain];
		let attempts;
		if (allInternal) {
			attempts = [() => this.sendInternal(c, context)];
		} else if (domainProvider && providerUsable[domainProvider]) {
			attempts = [domainProvider, ...providerOrder.filter(p => p !== domainProvider && providerUsable[p])]
				.map(p => providerSenders[p]);
		} else {
			attempts = [providerSenders[providerOrder.find(p => providerUsable[p]) || 'mailjet']];
		}

		const emailResults = [];
		let sendError = '';

		// 渠道每完成一组发送并保存记录后返回结果，后续发送失败仍保留已完成部分。
		for (let i = 0; i < attempts.length; i++) {
			sendError = '';
			try {
				for await (const delivery of attempts[i]()) {
					if (delivery.error) {
						sendError = delivery.error.message;
						break;
					}

					emailResults.push(...delivery.emails);
				}
			} catch (e) {
				// 还有下一家可试且一封都没发出去时吞掉错误换下一家；否则原样抛出，保持现行行为
				if (i === attempts.length - 1 || emailResults.length > 0) throw e;
				sendError = e.message;
			}
			if (!sendError || emailResults.length > 0) break;
		}

		if (!separate) {
			if (sendError) throw new BizError(sendError);
			return emailResults;
		}

		// 分开发送只返回尚未完成的收件人，供前端保留并重试。
		const sentRecipients = emailResults.flatMap(item =>
			JSON.parse(item.recipient).map(recipient => recipient.address)
		);
		return {
			emails: emailResults,
			failedRecipients: sendParams.receiveEmail.filter(address => !sentRecipients.includes(address)),
			error: sendError
		};
	},

	// 站内发送：普通发送共用一条发件记录，分开发送则每人一条，再写入站内收件箱。
	async *sendInternal(c, { separate, sendParams, saveParams, skipForward }) {
		const recipientGroups = separate
			? sendParams.receiveEmail.map(address => [address])
			: [sendParams.receiveEmail];
		for (const receiveEmail of recipientGroups) {
			const emailResult = await this.saveSentEmail(c, { ...saveParams, receiveEmail });
			const inboxAddresses = [...receiveEmail, ...sendParams.ccEmail, ...sendParams.bccEmail];
			// 收件副本要连内嵌图记录一起复制（emailResult.attList 只含真正附件），否则收件方看不到图片标志
			const fullAttList = await attService.selectAllByEmailIds(c, [emailResult.emailId]);
			const emailRowList = await this.HandleOnSiteEmail(c, inboxAddresses, emailResult, fullAttList);
			//系统通知（删除提醒、转发失败提醒）只站内投递，不再转发，避免提醒本身触发转发或转发失败循环
			if (!skipForward) {
				//转发改后台跑：发件响应不等转发完成，转发失败仍记日志（本身无重试）
				const forwardTask = this.forwardOnSiteEmail(c, emailRowList, { sendParams: { ...sendParams, receiveEmail } }).catch(e => console.error('转发失败：', e));
				if (c.executionCtx?.waitUntil) {
					c.executionCtx.waitUntil(forwardTask);
				} else {
					await forwardTask;
				}
			}
			yield { emails: [emailResult] };
		}
	},

	// CF 发送：普通发送一次提交所有收件人，分开发送逐人调用并保存结果。
	async *sendCloudflare(c, { separate, sendParams, saveParams }) {
		const recipientGroups = separate
			? sendParams.receiveEmail.map(address => [address])
			: [sendParams.receiveEmail];
		for (const receiveEmail of recipientGroups) {
			let result;
			try {
				result = await this.sendByCloudflareEmail(c, { ...sendParams, receiveEmail });
			} catch (error) {
				if (!separate) throw error;
				// 分开发送遇到渠道错误即停止，已成功的记录由入口汇总。
				yield { error: { message: error.message } };
				return;
			}
			const emailResult = await this.saveSentEmail(c, {
				...saveParams, receiveEmail, providerId: result.data.id
			});
			yield { emails: [emailResult] };
		}
	},

	// Resend 分开发送一次最多提交 100 封独立邮件，普通发送仍调用单封接口。
	async *sendResend(c, { separate, resendToken, sendParams, saveParams }) {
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
			if (!separate) throw error;
			yield { error: { message: error.message } };
			return;
		}
		if (result.error) {
			yield { error: result.error };
			return;
		}
		// 严格校验模式下，批量返回的邮件 ID 按提交顺序对应各收件人。
		const items = separate
			? sendParams.receiveEmail.map((address, index) => ({
				receiveEmail: [address], id: result.data.data[index].id
			}))
			: [{ receiveEmail: sendParams.receiveEmail, id: result.data?.id }];
		const emails = [];
		for (const item of items) {
			emails.push(await this.saveSentEmail(c, {
				...saveParams, receiveEmail: item.receiveEmail, providerId: item.id
			}));
		}
		yield { emails };
	},

	// 逐个提交型渠道（Sendkit/Brevo/Mailjet）的通用发信生成器：普通发送一次提交所有收件人，
	// 分开发送逐人调用单封接口。Resend 不走这里——它用批量接口一次提交，返回结构不同。
	// sendOne 由各家薄包装传入（已绑定好 token/配置），签名 (params) => Promise<{data?, error?}>。
	async *sendViaProvider(c, { separate, limitKey, sendOne, sendParams, saveParams }) {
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
				yield { error: { message: error.message } };
				return;
			}
			if (result.error) {
				yield { error: result.error };
				return;
			}
			const emailResult = await this.saveSentEmail(c, {
				...saveParams, receiveEmail, providerId: result.data?.id
			});
			yield { emails: [emailResult] };
		}
	},

	// Sendkit 无批量接口：普通发送一次提交所有收件人，分开发送逐人调用单封接口。
	async *sendSendkit(c, { separate, sendkitToken, sendParams, saveParams }) {
		yield* this.sendViaProvider(c, {
			separate, limitKey: 'sendkitRecipientLimit',
			sendOne: (params) => this.sendBySendkit(sendkitToken, params),
			sendParams, saveParams
		});
	},

	// Brevo 支持一次提交多收件人：普通发送一次提交所有收件人，分开发送逐人调用单封接口。
	async *sendBrevo(c, { separate, brevoToken, sendParams, saveParams }) {
		yield* this.sendViaProvider(c, {
			separate, limitKey: 'brevoRecipientLimit',
			sendOne: (params) => this.sendByBrevo(brevoToken, params),
			sendParams, saveParams
		});
	},

	// Mailjet 支持一次提交多收件人：普通发送一次提交所有收件人，分开发送逐人调用单封接口。
	// 链尾兜底：只有前面几家都没配置时才走到这里；未配置时抛明确错误，不静默失败。
	async *sendMailjet(c, { separate, mailjetConfig, sendParams, saveParams }) {
		if (!mailjetConfig?.apiKey || !mailjetConfig?.secretKey) {
			throw new BizError(t('mailjetNotConfigured'));
		}
		yield* this.sendViaProvider(c, {
			separate, limitKey: 'mailjetRecipientLimit',
			sendOne: (params) => this.sendByMailjet(mailjetConfig, params),
			sendParams, saveParams
		});
	},

	// 上游 d6e12fe：一次解析全部收件地址的最近发件人名（分开发送也只查一次）
	async latestSenderNames(c, addresses) {
		const db = orm(c);
		const address = sql`r.value`;
		const latest = db.select({ name: email.name })
			.from(email)
			.where(and(
				eq(sql`${email.sendEmail} COLLATE NOCASE`, address),
				eq(email.type, emailConst.type.RECEIVE),
				eq(email.isDel, isDel.NORMAL)
			))
			.orderBy(desc(email.emailId))
			.limit(1);

		const rows = await db.select({ address, name: sql`${latest}` })
			.from(sql`json_each(${JSON.stringify(addresses)}) AS r`).all();
		return new Map(rows.map(({ address, name }) => [address, name?.trim() || emailUtils.getName(address)]));
	},

	// 各渠道共用的发件记录保存：恢复正文图片 URL、保存附件并更新发送计数。
	async saveSentEmail(c, params) {
		const toRecipient = address => ({ address, name: params.recipientNames?.get(address) || '' });
		const {
			accountId, userId, name, subject, text, html, sendEmail, receiveEmail,
			ccEmail = [], bccEmail = [],
			providerId, messageId, sendType, useCloudflareEmail,
			roleRow, r2Domain, attachments
		} = params;
		const imageDataList = params.imageDataList.map(item => ({
			...item, type: attConst.type.EMBED, contentId: `<${item.contentId.replace(/^<|>$/g, '')}>`
		}));
		const emailData = {
			sendEmail, name, subject, text, accountId, userId,
			// 发件份也存发件/收件地址，收件地址搜索才搜得到（上游 dfe9d91）
			senderEmail: sendEmail,
			toEmail: receiveEmail.join(', '),
			content: this.imgReplace(html, imageDataList, r2Domain),
			status: useCloudflareEmail ? emailConst.status.DELIVERED : emailConst.status.SENT,
			type: emailConst.type.SEND,
			// 发件份直接已读：unread 只对收到的邮件有意义（上游 ee25962）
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
		if (roleRow.sendCount && roleRow.sendType !== 'internal') {
			await userService.incrUserSendCount(c, deliveredCount, userId);
		}

		const files = await attService.prepareSendAttachments(attachments ?? []);
		const emailResult = await this.insertEmailWithAttachments(c, emailData, [...imageDataList, ...files]);
		await attService.uploadSentAttachments(c, imageDataList, files);

		const dateStr = dayjs().format('YYYY-MM-DD');
		let daySendTotal = await c.env.kv.get(kvConst.SEND_DAY_COUNT + dateStr);

		//记录每天发件次数统计
		if (!daySendTotal) {
			await c.env.kv.put(kvConst.SEND_DAY_COUNT + dateStr, JSON.stringify(deliveredCount), { expirationTtl: 60 * 60 * 24 });
		} else  {
			daySendTotal = Number(daySendTotal) + deliveredCount
			await c.env.kv.put(kvConst.SEND_DAY_COUNT + dateStr, JSON.stringify(daySendTotal), { expirationTtl: 60 * 60 * 24 });
		}

		return emailResult;
	},

	// 附件已在 Resend 处理器中校验，批量接口为每位收件人构造独立邮件。
	async sendBatchByResend(resendToken, params) {
		const resend = new Resend(resendToken);
		const sendForm = {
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

	async sendByCloudflareEmail(c, params) {
		const sendForm = {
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

		const result = await c.env.email.send(sendForm);

		return {
			data: {
				id: result.messageId
			}
		};
	},

	async sendByResend(resendToken, params) {
		const resend = new Resend(resendToken);

		const sendForm = {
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

		if (params.sendType === 'reply') {
			sendForm.headers = {
				'in-reply-to': params.messageId,
				'references': params.messageId
			};
		}

		return await resend.emails.send(sendForm);
	},

	async sendBySendkit(sendkitToken, params) {
		const sendForm = {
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

		const result = await response.json().catch(() => ({}));

		if (!response.ok) {
			return { error: { message: result.message || result.error || `Sendkit error: ${response.status}` } };
		}

		return { data: { id: result.id } };
	},

	async toSendkitAttachments(attachments = []) {
		const resendAttachments = await this.toResendAttachments(attachments);

		return resendAttachments.map(attachment => {
			const item = {
				filename: attachment.filename,
				content: attachment.content,
				content_type: attachment.contentType
			};

			if (attachment.contentId) {
				item.content_id = attachment.contentId.replace(/^<|>$/g, '');
			}

			return item;
		});
	},

	async sendByBrevo(brevoToken, params) {
		const sendForm = {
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

		const result = await response.json().catch(() => ({}));

		if (!response.ok) {
			return { error: { message: result.message || result.error || `Brevo error: ${response.status}` } };
		}

		return { data: { id: result.messageId } };
	},

	async toBrevoAttachments(attachments = []) {
		const resendAttachments = await this.toResendAttachments(attachments);

		return resendAttachments.map(attachment => {
			const item = {
				name: attachment.filename,
				content: attachment.content
			};

			if (attachment.contentId) {
				item.contentId = attachment.contentId.replace(/^<|>$/g, '');
			}

			return item;
		});
	},

	async sendByMailjet(mailjetConfig, params) {
		const message = {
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
		const result = (() => { try { return JSON.parse(rawText); } catch { return {}; } })();
		const mjMessage = result.Messages?.[0];
		const mjError = mjMessage?.Errors?.[0];
		// 正则没抠到时回落解析值（可能丢精度，但总比存空强；正常返回正则一定能抠到）
		const rawMessageId = rawText.match(/"MessageID"\s*:\s*(\d+)/)?.[1]
			?? mjMessage?.To?.[0]?.MessageID;

		if (!response.ok || mjMessage?.Status === 'error') {
			return { error: { message: mjError?.ErrorMessage || result.ErrorMessage || result.message || `Mailjet error: ${response.status}` } };
		}

		return { data: { id: rawMessageId } };
	},

	async toMailjetAttachments(attachments = []) {
		const resendAttachments = await this.toResendAttachments(attachments);

		return resendAttachments.map(attachment => {
			const item = {
				ContentType: attachment.contentType || 'application/octet-stream',
				Filename: attachment.filename,
				Base64Content: attachment.content
			};

			if (attachment.contentId) {
				item.ContentID = attachment.contentId.replace(/^<|>$/g, '');
			}

			return item;
		});
	},

	async toCloudflareAttachments(attachments) {
		const arrayBufferAttachments = await this.toArrayBufferAttachments(attachments);

		return arrayBufferAttachments.map(attachment => {
			const item = {
				content: attachment.content,
				filename: attachment.filename,
				type: attachment.mimeType || attachment.contentType || attachment.type || 'application/octet-stream',
				disposition: attachment.contentId ? 'inline' : 'attachment'
			};

			if (attachment.contentId) {
				item.contentId = attachment.contentId.replace(/^<|>$/g, '');
			}

			return item;
		});
	},

	async toResendAttachments(attachments = []) {
		const result = [];

		for (const attachment of attachments) {
			const content = await this.toAttachmentBase64(attachment);
			if (!content) {
				continue;
			}

			result.push({
				...attachment,
				content,
				contentType: attachment.contentType || attachment.mimeType || attachment.type || 'application/octet-stream'
			});
		}

		return result;
	},

	async toArrayBufferAttachments(attachments = []) {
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

	async toAttachmentBase64(attachment) {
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

	async toAttachmentArrayBuffer(attachment) {
		let content = attachment.content;

		if (!content) {
			return null;
		}

		if (content instanceof ArrayBuffer) {
			return content;
		}

		if (content instanceof Uint8Array) {
			return content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength);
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
	async HandleOnSiteEmail(c, receiveEmail, sendEmailData, attList) {

		const { noRecipient  } = await settingService.query(c);

		//查询所有收件人账号信息
		let accountList = await orm(c).select().from(account).where(inArray(sql`${account.email} COLLATE NOCASE`, receiveEmail)).all();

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
				const rows = await orm(c).select().from(account)
					.where(inArray(sql`${account.email} COLLATE NOCASE`, needed)).all();
				baseAccounts.push(...rows);
			}
		}

		// 合并精确匹配和基础地址匹配的账号用于权限查询
		const allAccounts = [...accountList, ...baseAccounts];

		//查询所有收件人权限身份
		const userIds = allAccounts.map(accountRow => accountRow.userId);
		let roleList = await roleService.selectByUserIds(c, userIds);

		//封装数据库准备保存到数据库
		const emailDataList = [];

		for (const email of receiveEmail) {

			//把发件人邮件改成收件
			const emailValues = {...sendEmailData}
			// 站内投递的收件份是未读（发件份已置已读，展开时会带过来，上游 ee25962）
			emailValues.unread = emailConst.unread.UNREAD;
			emailValues.bcc = '[]';
			emailValues.status = emailConst.status.RECEIVE;
			emailValues.type = emailConst.type.RECEIVE;
			emailValues.toEmail = email;
			emailValues.toName = emailUtils.getName(email);
			emailValues.emailId = null;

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

				let { banEmail, availDomain } = roleRow;

				//如果收件人没有这个域名的使用权限和有邮件拦截，就把邮件改为拒收状态
				if (email !== c.env.admin) {

					if (!roleService.hasAvailDomainPerm(availDomain, email)) {
						emailValues.status = emailConst.status.BOUNCED;
						emailValues.message = `The recipient <${email}> is not authorized to use this domain.`;
					} else if(roleService.isBanEmail(banEmail, sendEmailData.sendEmail)) {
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

			const emailRow = await orm(c).insert(email).values(emailData).returning().get();
			emailRowList.push(emailRow);
			// 站内信同样：有 userId 推收件箱，无人收件只推全部邮件。
			notifyMailWsFromContext(c, emailRow);

			//设置附件保存
			for (const attRow of attList) {
				const attValues = {...attRow};
				attValues.emailId = emailRow.emailId;
				attValues.accountId = emailRow.accountId;
				attValues.userId = emailRow.userId;
				attValues.attId = null;
				await orm(c).insert(att).values(attValues).run();
			}

		}

		const bouncedEmail = emailDataList.find(emailRow => emailRow.status === emailConst.status.BOUNCED);


		let status = emailConst.status.DELIVERED;
		let message = ''
		//如果有拒收邮件，就把发件人的邮件改成拒收
		if (bouncedEmail) {
			const messageJson = { message: bouncedEmail.message };
			message = JSON.stringify(messageJson);
			status = emailConst.status.BOUNCED;
		}

		await orm(c).update(email).set({ status, message: message }).where(eq(email.emailId, sendEmailData.emailId)).run();

		return emailRowList;
	},

	// 转发失败提醒：给管理员发一封站内通知（跳过转发，避免提醒本身再触发转发循环）。
	// 同一转发地址 30 分钟内只提醒一次，避免转发持续故障时刷屏。
	// 提醒本身绝不能抛错影响邮件流程，全程 try/catch，只记日志。
	// 系统通知发件账号：优先用系统设置里的通知邮箱，留空或邮箱不存在时退回管理员账号；
	// 发送时实时查设置，换邮箱只影响之后的新通知，已发送的通知不受影响
	async getNotifySender(c) {
		const setting = await settingService.query(c).catch(() => null);
		// 系统通知总开关（默认开）：关了之后转发失败、备份失败、管理员删除三类提醒都不发；
		// 三类提醒都走这里取发件人，返回 null 即全部停发
		if (settingService.notifyFlag(setting, 'notifyStatus') === settingConst.notifyStatus.CLOSE) return null;
		const notifyEmail = setting?.notifyEmail?.trim();
		if (notifyEmail) {
			const notify = await orm(c).select().from(account).where(eq(account.email, notifyEmail)).get();
			if (notify) return notify;
			console.warn(`通知邮箱 ${notifyEmail} 不存在，退回管理员账号发送`);
		}
		return await orm(c).select().from(account).where(eq(account.email, c.env.admin)).get();
	},

	// 转发失败提醒开关（默认开，1=开、0=关，与管理员删除通知开关同约定）：只停这一类，总开关另在 getNotifySender 里管
	async isForwardFailNotifyEnabled(c) {
		const setting = await settingService.query(c).catch(() => null);
		return settingService.notifyFlag(setting, 'forwardFailNotify') !== 0;
	},

	// 备份失败提醒开关（默认开，1=开、0=关）：只停这一类，总开关另在 getNotifySender 里管
	async isBackupFailNotifyEnabled(c) {
		const setting = await settingService.query(c).catch(() => null);
		return settingService.notifyFlag(setting, 'backupFailNotify') !== 0;
	},

	async notifyForwardFailed(c, { address, rows, error, accountId }) {
		try {
			if (!await this.isForwardFailNotifyEnabled(c)) return;
			const sender = await this.getNotifySender(c);
			if (!sender) return;
			// 通知发给该邮箱的拥有者；没带账号时退回管理员
			let targetEmail = c.env.admin;
			if (accountId) {
				const owner = await accountService.selectById(c, accountId);
				if (owner) targetEmail = owner.email;
			}
			const kv = c.env?.kv;
			if (kv) {
				try {
					const throttleKey = `forward-notify-last:${accountId || 'admin'}:${address}`;
					const last = await kv.get(throttleKey);
					if (last && Date.now() - Number(last) < 30 * 60 * 1000) return;
					await kv.put(throttleKey, String(Date.now()));
				} catch (e) {
					console.error('转发提醒节流读写失败：', e);
				}
			}
			// 目标未验证时自动加进 Cloudflare 目标地址（CF 会自动发验证邮件）；没配 Token 时保持手动指引
			let verifyAction = null;
			if (/not (a )?verified|unverified/i.test(String(error?.message || error || ''))) {
				verifyAction = 'manual';
				if (c.env.cf_routing_token && c.env.cf_account_id) {
					const auto = await this.ensureDestinationVerified(c, address);
					if (auto !== 'failed') verifyAction = auto;
				}
			}
			const notice = buildForwardFailNotice(address, rows, error, verifyAction);
			await this.send(c, {
				accountId: sender.accountId,
				name: '系统通知',
				receiveEmail: [targetEmail],
				subject: notice.subject,
				content: notice.html,
				text: notice.text,
				skipForward: true
			}, sender.userId);
		} catch (e) {
			console.error('转发失败提醒发送失败：', e);
		}
	},

	// 把目标地址加进 Cloudflare 目标地址列表，CF 会自动往该邮箱发验证邮件
	// 返回 added（已加，验证邮件已发）/ exists（之前已加过）/ verified（已验证通过）/ failed（没加上）
	async ensureDestinationVerified(c, address) {
		const kv = c.env?.kv;
		const autoKey = `forward-autoadd:${address}`;
		try {
			if (kv) {
				const prev = await kv.get(autoKey);
				if (prev) {
					const rec = JSON.parse(prev);
					if (rec.status === 'added' && Date.now() - rec.time < 24 * 3600 * 1000) return 'exists';
				}
			}
		} catch (e) {
			console.error('自动添加节流读取失败：', e);
		}
		try {
			const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${c.env.cf_account_id}/email/routing/addresses`, {
				method: 'POST',
				headers: { 'Authorization': `Bearer ${c.env.cf_routing_token}`, 'Content-Type': 'application/json' },
				body: JSON.stringify({ email: address })
			});
			const data = await res.json();
			if (data.success) {
				if (data.result?.verified) return 'verified';
				try {
					if (kv) await kv.put(autoKey, JSON.stringify({ status: 'added', time: Date.now() }));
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
	matchForwardRule({ ruleEmail, userEmail, toEmail, ruleMatch }) {
		const list = String(ruleEmail || '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean);
		if (ruleMatch === 'user') {
			return !!(userEmail && list.includes(String(userEmail).toLowerCase()));
		}
		return !!(toEmail && list.includes(String(toEmail).toLowerCase()));
	},

	//站内邮件不经过 email 事件，在这里按转发规则推送
	async forwardOnSiteEmail(c, emailRowList, { sendParams }) {

		const setting = await settingService.query(c);
		const { tgBotStatus, tgChatId } = settingService.tgConfig(setting);
		const { webhookStatus, webhookUrl, webhookRetry, webhookSecret } = settingService.webhookConfig(setting);
		const { ruleEmail, ruleType, ruleMatch } = settingService.globalForward(setting);

		// 转发规则只影响 TG 与 Webhook 推送
		let notifyRows = emailRowList;
		if (ruleType === settingConst.ruleType.RULE) {
			if (ruleMatch === 'user') {
				// 按用户：批量查收件邮箱所属用户的登录邮箱再过滤
				const userIds = [...new Set(emailRowList.map(row => row.userId).filter(Boolean))];
				const userRows = userIds.length
					? await orm(c).select({ userId: user.userId, email: user.email }).from(user).where(inArray(user.userId, userIds)).all()
					: [];
				const userEmailById = Object.fromEntries(userRows.map(row => [row.userId, row.email]));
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
				await telegramService.sendEmailToBot(c, emailRow);
			}

			//转发到 Webhook
			if (webhookStatus === settingConst.webhookStatus.OPEN && webhookUrl) {
				await webhookService.sendEmail(c, emailRow, webhookUrl, webhookRetry, webhookSecret);
			}

		}

		//按收件账号转发到其他邮箱。发件人用站内实际发件人，信头收件人保留原收件人，信封送到已验证地址。
		//同一目标地址的收件行合并成一次发送，失败时按账号分别通知各自的拥有者。
		const accountIds = [...new Set(emailRowList.map(row => row.accountId).filter(Boolean))];
		if (accountIds.length === 0) {
			return;
		}
		const accounts = await orm(c).select().from(account).where(inArray(account.accountId, accountIds)).all();
		const accountById = new Map(accounts.map(a => [a.accountId, a]));
		const groups = new Map();
		for (const row of emailRowList) {
			const acc = accountById.get(row.accountId);
			if (!acc || acc.forwardStatus !== settingConst.forwardStatus.OPEN || !acc.forwardEmail) {
				continue;
			}
			// 不符合该账号转发规则的邮件不转发，只留收件箱
			if (!matchesForwardRule(acc, { from: row.sendEmail, subject: row.subject })) {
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
				const result = await forwardMime.send(c.env.forward, params, address);
				if (result?.error) {
					console.error(`转发邮箱 ${address} 失败：`, result.error);
					for (const accountId of group.accountIds) {
						await this.notifyForwardFailed(c, { address, rows: group.rows.filter(r => r.accountId === accountId), error: result.error, accountId });
					}
				}
			} catch (e) {
				console.error(`转发邮箱 ${address} 失败：`, e);
				for (const accountId of group.accountIds) {
					await this.notifyForwardFailed(c, { address, rows: group.rows.filter(r => r.accountId === accountId), error: e, accountId });
				}
			}
		}));

	},

	imgReplace(content, cidAttList, r2domain) {

		if (!content) {
			return ''
		}

		const images = imageTags(content);

		const useAtts = []

		for (const img of images) {

			const src = img.attrs.get('src');
			if (src && src.startsWith('cid:') && cidAttList) {

				const cid = src.replace(/^cid:/, '');
				const attCidIndex = cidAttList.findIndex(cidAtt => cidAtt.contentId.replace(/^<|>$/g, '') === cid);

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

	selectById(c, emailId) {
		return orm(c).select().from(email).where(
			and(eq(email.emailId, emailId),
				eq(email.isDel, isDel.NORMAL)))
			.get();
	},

	// 批量取邮件行（删前取通知所需字段，含已软删的）
	// D1 单条语句最多 100 个绑定参数（2026-11-20 实测：100 个通过，101 个报 too many SQL variables）；
	// inArray 每 id 占 1 个参数，超 100 个 id 必须分批（与 clearSpam/cleanSpam 的 batchSize=95 同一个口径）
	async selectByIds(c, emailIds) {
		const ids = emailIds.map(Number).filter(n => !isNaN(n));
		if (ids.length === 0) return [];
		const rows = [];
		for (let i = 0; i < ids.length; i += 95) {
			const chunk = await orm(c).select({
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

	async latest(c, params, userId) {
		let { emailId, accountId, allReceive } = params;
		allReceive = Number(allReceive);

		if (isNaN(allReceive)) {
			let accountRow = await accountService.selectById(c, accountId);
			allReceive = accountRow.allReceive;
		}

		const list = await orm(c).select({ ...emailListColumns }).from(email)
			.innerJoin(
				account,
				eq(account.accountId, email.accountId)
			)
			.where(
				and(
					gt(email.emailId, emailId),
					eq(email.userId, userId),
					eq(email.isDel, isDel.NORMAL),
					eq(email.isSpam, 0),
					eq(account.isDel, isDel.NORMAL),
					allReceive ? undefined : eq(email.accountId, accountId),
					// 收件箱增量补拉只补收件箱的信，已移进文件夹的不往收件箱列表里塞（上游 3669d91）
					eq(email.folderId, 0),
					eq(email.type, emailConst.type.RECEIVE)
				))
			.orderBy(desc(email.emailId))
			.limit(50);

		await this.fillMissingSummaries(c, list);
		return list;
	},

	// 取同一批发送的全部邮件 id（发件份 + 收件份），供全部邮件成对删除用
	// 配对 key 与列表去重一致：发件人 + 主题 + 创建时间（秒）+ 收件人名单
	// D1 单条语句最多 100 个绑定参数：配对查询每 id 占 4 个参数，26 个 id 就超限；
	// 按每批 20 个 id 分批查（首查 20 参数，配对查至多 80 参数），结果汇总去重
	async expandToSendGroup(c, emailIds) {
		const allGroupIds = new Set();
		let foundAny = false;
		for (let i = 0; i < emailIds.length; i += 20) {
			const chunkIds = emailIds.slice(i, i + 20);
			const rows = await orm(c).select({
				sendEmail: email.sendEmail,
				subject: email.subject,
				createTime: email.createTime,
				recipient: email.recipient,
			}).from(email).where(inArray(email.emailId, chunkIds)).all();
			if (rows.length === 0) continue;
			foundAny = true;
			const group = await orm(c).select({ emailId: email.emailId }).from(email).where(
				or(...rows.map(row => and(
					eq(email.sendEmail, row.sendEmail),
					eq(email.subject, row.subject),
					eq(email.createTime, row.createTime),
					eq(email.recipient, row.recipient),
				)))
			).all();
			for (const g of group) allGroupIds.add(g.emailId);
		}
		// 全部 id 在库里都不存在时返回原 id（与改前一致：调用方继续走删除流程，各步都是空操作）
		if (!foundAny) return emailIds;
		return [...allGroupIds];
	},

	async physicsDelete(c, params) {
		let { emailIds } = params;
		emailIds = emailIds.split(',').map(Number);
		await attService.removeByEmailIds(c, emailIds);
		await starService.removeByEmailIds(c, emailIds);
		// 删除语句也按 95 分批：成对删除展开后 id 数可能翻倍，单条 inArray 超 100 个参数会报 too many SQL variables
		for (let i = 0; i < emailIds.length; i += 95) {
			await orm(c).delete(email).where(inArray(email.emailId, emailIds.slice(i, i + 95))).run();
		}
		return emailIds;
	},

	async physicsDeleteUserIds(c, userIds) {
		await attService.removeByUserIds(c, userIds);
		await orm(c).delete(email).where(inArray(email.userId, userIds)).run();
	},

	updateEmailStatus(c, params) {
		const { status, resendEmailId, message } = params;
		return orm(c).update(email).set({
			status: status,
			message: message
		}).where(eq(email.resendEmailId, resendEmailId)).returning().get();
	},

	// 用户管理页计数（fork 口径：正常数排除垃圾，回收站数单独传 TRASH）
	userEmailCountQuery(db, userIds, type, del = isDel.NORMAL) {
		return db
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

	async allList(c, params) {

		let { emailId, size, name, subject, accountEmail, userEmail, accountId, type, timeSort, text, searchType, startDate, endDate } = params;

		size = Number(size);
		emailId = Number(emailId) || 0;
		timeSort = Number(timeSort);

		if (type === undefined) {
			type = 'receive';
		}

		if (isNaN(size)) {
			size = 10;
		}

		if (size > 50) {
			size = 50;
		}

		const filters = this.allEmailListFilters({ emailId, name, subject, accountEmail, userEmail, accountId, type, timeSort, text, searchType, startDate, endDate });
		const countFilters = this.allEmailListFilters({ emailId, name, subject, accountEmail, userEmail, accountId, type, timeSort, text, searchType, startDate, endDate, withCursor: false });
		const searchUser = Boolean(text?.trim() && searchType === 'user');

		const listWhere = and(...filters);
		const countWhere = and(...countFilters);
		const query = orm(c).select({
			...emailListColumns,
			userEmail: user.email,
			// 列表回形针标识：只算真正附件（type=ATT），正文内嵌图不算
			hasAttachment: sql`EXISTS (SELECT 1 FROM ${att} WHERE ${att.emailId} = ${email.emailId} AND ${att.type} = ${attConst.type.ATT})`.as('hasAttachment'),
			// 列表图片标识：正文有内嵌图（type=EMBED）时显示；正文引用了站内存放的图片也算（补历史漏记的内嵌图记录）
			hasInlineImage: sql`EXISTS (SELECT 1 FROM ${att} WHERE ${att.emailId} = ${email.emailId} AND ${att.type} = ${attConst.type.EMBED})`.as('hasInlineImage'),
			// 同一批发送的副本数（发件份 + 收件份）：>1 时列表显示副本标志
			pairCount: sql`(SELECT COUNT(*) FROM ${email} AS p
				WHERE p.send_email = ${email.sendEmail}
				AND p.subject = ${email.subject}
				AND p.create_time = ${email.createTime}
				AND p.recipient = ${email.recipient}
				AND p.message_id = ${email.messageId})`.as('pairCount')
		})
			.from(email)
			.leftJoin(user, eq(email.userId, user.userId));
		if (listWhere) query.where(listWhere);

		// count 不搜用户时无需 join user
		const queryCount = userEmail || searchUser
			? orm(c).select({ total: count() })
				.from(email)
				.leftJoin(user, eq(email.userId, user.userId))
			: orm(c).select({ total: count() })
				.from(email);
		if (countWhere) queryCount.where(countWhere);

		if (timeSort) {
			query.orderBy(asc(email.emailId));
		} else {
			query.orderBy(desc(email.emailId));
		}

		// 翻页只查列表，第一页同批查总数与最新邮件（上游 1173099）。
		// 不用上游「总数减保存中」的捷径：fork 全部邮件计数还排除垃圾并去重，口径不同。
		const db = orm(c);
		const listQuery = query.limit(size);
		if (emailId) {
			const list = await listQuery.all();
			await this.fillMissingSummaries(c, list);
			return { list };
		}

		const latestEmailQuery = db.select({
			emailId: email.emailId,
			accountId: email.accountId,
			userId: email.userId,
		}).from(email)
			.where(eq(email.type, emailConst.type.RECEIVE))
			.orderBy(desc(email.emailId)).limit(1);

		const [list, [totalRow], [latestEmail]] = await db.batch([listQuery, queryCount, latestEmailQuery]);
		await this.fillMissingSummaries(c, list);

		return {
			list,
			total: totalRow.total,
			latestEmail: latestEmail ?? { emailId: 0, accountId: 0, userId: 0 }
		};
	},

	// 管理区下钻第一级：用户列表，带邮箱数/邮件数/附件数（口径与全部邮件、全部附件列表一致：
	// 邮件不含垃圾与保存中，附件只算真正附件且所属邮件未删）。注销用户也列出（isDel 标记），
	// 他们的邮件还在站里，管理员仍要能进去看。
	async adminUsers(c) {
		const db = orm(c);
		const users = await db.select({
			userId: user.userId,
			email: user.email,
			type: user.type,
			status: user.status,
			isDel: user.isDel,
			roleName: role.name,
		}).from(user).leftJoin(role, eq(user.type, role.roleId)).orderBy(asc(user.userId)).all();
		const [accountCounts, emailCounts, attCounts, receiveCounts, sendCounts, unreadCounts, lastEmails, attSizes] = await db.batch([
			db.select({ userId: account.userId, total: count() }).from(account)
				.where(eq(account.isDel, isDel.NORMAL)).groupBy(account.userId),
			db.select({ userId: email.userId, total: count() }).from(email)
				.where(and(eq(email.isDel, isDel.NORMAL), eq(email.isSpam, 0), this.sendPairDedupCondition()))
				.groupBy(email.userId),
			db.select({ userId: att.userId, total: count() }).from(att)
				.innerJoin(email, eq(att.emailId, email.emailId))
				.where(and(eq(att.type, attConst.type.ATT), eq(email.isDel, isDel.NORMAL)))
				.groupBy(att.userId),
			// 收件/发件分开计数，口径与用户列表页一致（不去重）
			db.select({ userId: email.userId, total: count() }).from(email)
				.where(and(eq(email.type, emailConst.type.RECEIVE), eq(email.isDel, isDel.NORMAL), eq(email.isSpam, 0)))
				.groupBy(email.userId),
			db.select({ userId: email.userId, total: count() }).from(email)
				.where(and(eq(email.type, emailConst.type.SEND), eq(email.isDel, isDel.NORMAL), eq(email.isSpam, 0)))
				.groupBy(email.userId),
			db.select({ userId: email.userId, total: count() }).from(email)
				.where(and(eq(email.type, emailConst.type.RECEIVE), eq(email.unread, emailConst.unread.UNREAD), eq(email.isDel, isDel.NORMAL), eq(email.isSpam, 0)))
				.groupBy(email.userId),
			db.select({ userId: email.userId, lastTime: max(email.createTime) }).from(email)
				.where(and(eq(email.isDel, isDel.NORMAL), eq(email.isSpam, 0)))
				.groupBy(email.userId),
			db.select({ userId: att.userId, totalSize: sum(att.size), lastTime: max(att.createTime) }).from(att)
				.innerJoin(email, eq(att.emailId, email.emailId))
				.where(and(eq(att.type, attConst.type.ATT), eq(email.isDel, isDel.NORMAL)))
				.groupBy(att.userId),
		]);
		const toMap = rows => Object.fromEntries(rows.map(r => [r.userId, Number(r.total)]));
		const accMap = toMap(accountCounts), mailMap = toMap(emailCounts), attMap = toMap(attCounts);
		const receiveMap = toMap(receiveCounts), sendMap = toMap(sendCounts), unreadMap = toMap(unreadCounts);
		const lastMailMap = Object.fromEntries(lastEmails.map(r => [r.userId, r.lastTime]));
		const attSizeMap = Object.fromEntries(attSizes.map(r => [r.userId, {size: Number(r.totalSize) || 0, lastTime: r.lastTime}]));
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
	async adminAccounts(c, userId) {
		userId = Number(userId);
		const db = orm(c);
		const userRow = await db.select({ email: user.email }).from(user)
			.where(eq(user.userId, userId)).get();
		// userId=0 是「全部」层级：列全站所有邮箱
		const allUsers = !userId;
		const accounts = await db.select({
			accountId: account.accountId,
			email: account.email,
			name: account.name,
			sort: account.sort,
		}).from(account)
			.where(and(allUsers ? undefined : eq(account.userId, userId), eq(account.isDel, isDel.NORMAL)))
			.orderBy(asc(account.sort), asc(account.accountId)).all();
		const [emailCounts, unreadCounts, attCounts] = await db.batch([
			db.select({ accountId: email.accountId, total: count() }).from(email)
				.where(and(allUsers ? undefined : eq(email.userId, userId), eq(email.isDel, isDel.NORMAL), eq(email.isSpam, 0), this.sendPairDedupCondition()))
				.groupBy(email.accountId),
			db.select({ accountId: email.accountId, total: count() }).from(email)
				.where(and(allUsers ? undefined : eq(email.userId, userId), eq(email.type, emailConst.type.RECEIVE), eq(email.unread, emailConst.unread.UNREAD), eq(email.isDel, isDel.NORMAL), eq(email.isSpam, 0)))
				.groupBy(email.accountId),
			db.select({ accountId: att.accountId, total: count() }).from(att)
				.innerJoin(email, eq(att.emailId, email.emailId))
				.where(and(allUsers ? undefined : eq(att.userId, userId), eq(att.type, attConst.type.ATT), eq(email.isDel, isDel.NORMAL)))
				.groupBy(att.accountId),
		]);
		const toMap = rows => Object.fromEntries(rows.map(r => [r.accountId, Number(r.total)]));
		const mailMap = toMap(emailCounts), unreadMap = toMap(unreadCounts), attMap = toMap(attCounts);
		const list = accounts.map(a => ({
			...a,
			isPrimary: !!userRow && a.email.toLowerCase() === userRow.email.toLowerCase(),
			emailCount: mailMap[a.accountId] || 0,
			unreadCount: unreadMap[a.accountId] || 0,
			attCount: attMap[a.accountId] || 0,
		}));
		list.sort((x, y) => (y.isPrimary - x.isPrimary) || (x.sort - y.sort) || (x.accountId - y.accountId));
		return list;
	},

	async allEmailLatest(c, params) {

		const { emailId } = params;

		let list = await orm(c).select({
			...emailListColumns,
			userEmail: user.email,
			hasAttachment: sql`EXISTS (SELECT 1 FROM ${att} WHERE ${att.emailId} = ${email.emailId} AND ${att.type} = ${attConst.type.ATT})`.as('hasAttachment'),
			hasInlineImage: sql`EXISTS (SELECT 1 FROM ${att} WHERE ${att.emailId} = ${email.emailId} AND ${att.type} = ${attConst.type.EMBED})`.as('hasInlineImage'),
			// 同一批发送的副本数（发件份 + 收件份）：>1 时列表显示副本标志
			pairCount: sql`(SELECT COUNT(*) FROM ${email} AS p
				WHERE p.send_email = ${email.sendEmail}
				AND p.subject = ${email.subject}
				AND p.create_time = ${email.createTime}
				AND p.recipient = ${email.recipient}
				AND p.message_id = ${email.messageId})`.as('pairCount')
		}).from(email)
			.leftJoin(user, eq(email.userId, user.userId))
			.where(
				and(
					gt(email.emailId, emailId),
					eq(email.type, emailConst.type.RECEIVE)
				))
			.orderBy(desc(email.emailId))
			.limit(50);

		await this.fillMissingSummaries(c, list);
		return list;
	},

	// 管理员恢复账号数据时只恢复墓碑（is_del=1）的邮件，用户移入回收站（2）的邮件仍由用户处理。
	async restoreByUserId(c, userId) {
		await orm(c).update(email).set({ isDel: isDel.NORMAL })
			.where(and(eq(email.userId, userId), eq(email.isDel, isDel.DELETE))).run();
	},


	// 回收站过期自动清理（上游 d2c2913，is_del=2 回收站语义）：在回收站里
	// 超过保留天数（按 trash_time 算，不按创建时间）的邮件彻底删除，附件/星标由
	// physicsDelete 连带清。trash_time 为空的历史回收站邮件不清理（不知道何时移入，
	// 不能按创建时间猜）。保留天数默认 30，设 0 关闭。
	async cleanTrash(c, days) {
		if (!Number.isSafeInteger(days) || days <= 0) {
			return;
		}
		const cutoff = dayjs().subtract(days, 'day').format('YYYY-MM-DD HH:mm:ss');
		const batchSize = 95;
		while (true) {
			const rows = await orm(c)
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
			const claimed = await orm(c).update(email)
				.set({ trashTime: null })
				.where(and(
					eq(email.isDel, emailConst.TRASH),
					lt(email.trashTime, cutoff),
					inArray(email.emailId, rows.map(row => row.emailId)),
				))
				.returning({ emailId: email.emailId }).all();
			if (claimed.length) {
				await this.physicsDelete(c, { emailIds: claimed.map(row => row.emailId).join(',') });
			}
			if (rows.length < batchSize) {
				break;
			}
		}
	},

	async autoClean(c) {
		const { autoCleanDays, autoCleanExclude, trashCleanDays } = settingService.autoCleanConfig(await settingService.query(c));
		// 回收站清理失败不能拦住后面的全局清理，只记日志，下小时再清
		try {
			await this.cleanTrash(c, trashCleanDays);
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

		let excludeUserIds = [];
		if (excludeEmails.length) {
			const rows = await orm(c)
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
			const conditions = [lt(email.createTime, cutoff), ne(email.isDel, emailConst.TRASH)];
			if (excludeUserIds.length) {
				conditions.push(notInArray(email.userId, excludeUserIds));
			}

			const rows = await orm(c)
				.select({ emailId: email.emailId })
				.from(email)
				.where(and(...conditions))
				.limit(batchSize)
				.all();

			if (!rows.length) {
				break;
			}

			const emailIds = rows.map(row => row.emailId);
			await this.physicsDelete(c, { emailIds: emailIds.join(',') });

			if (rows.length < batchSize) {
				break;
			}
		}
	},

	// 垃圾箱自动清理（跟 Gmail 一样）：垃圾箱里超过 30 天的邮件彻底删除；定时任务每小时跑一次
	async cleanSpam(c) {
		const cutoff = dayjs().subtract(30, 'day').format('YYYY-MM-DD HH:mm:ss');
		const batchSize = 95;
		while (true) {
			const rows = await orm(c)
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
			await this.physicsDelete(c, { emailIds: rows.map(row => row.emailId).join(',') });
			if (rows.length < batchSize) {
				break;
			}
		}
	},

	async batchDelete(c, params) {
		let { sendName, sendEmail, toEmail, subject, startTime, endTime, type  } = params

		let right = type === 'left' || type === 'include'
		let left = type === 'include'

		const conditions = []

		if (sendName) {
			conditions.push(like(email.name,`${left ? '%' : ''}${sendName}${right ? '%' : ''}`))
		}

		if (subject) {
			conditions.push(like(email.subject,`${left ? '%' : ''}${subject}${right ? '%' : ''}`))
		}

		if (sendEmail) {
			conditions.push(like(email.sendEmail,`${left ? '%' : ''}${sendEmail}${right ? '%' : ''}`))
		}

		if (toEmail) {
			conditions.push(like(email.toEmail,`${left ? '%' : ''}${toEmail}${right ? '%' : ''}`))
		}

		if (startTime && endTime) {
			conditions.push(gte(email.createTime,`${startTime}`))
			conditions.push(lte(email.createTime,`${endTime}`))
		}

		if (conditions.length === 0) {
			return [];
		}

		const where = conditions.length > 1 ? and(...conditions) : conditions[0];

		// 删前先取行，供删除通知用
		const rows = await orm(c).select({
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

		await attService.removeByEmailIds(c, emailIds);

		await orm(c).delete(email).where(where).run();

		return rows;
	},

	async physicsDeleteByAccountId(c, accountId) {
		await attService.removeByAccountId(c, accountId);
		await orm(c).delete(email).where(eq(email.accountId, accountId)).run();
	},

	// 标已读/未读：unread 参数传 UNREAD 时标未读，其余标已读（上游 d9749ce 的统一接口；
	// fork 原有 /email/unread 端点保留，两条路都通）。只改自己的邮件，批量按 95 分批
	async read(c, params, userId) {
		const { emailIds } = params;
		const unread = params.unread === emailConst.unread.UNREAD ? emailConst.unread.UNREAD : emailConst.unread.READ;
		await this.setUnread(c, emailIds, unread, userId);
	},

	// 标为未读：read() 的镜像操作，只改自己的邮件
	async unread(c, params, userId) {
		await this.setUnread(c, params.emailIds, emailConst.unread.UNREAD, userId);
	},

	async setUnread(c, emailIds, unread, userId) {
		const ids = (Array.isArray(emailIds) ? emailIds : [emailIds]).map(Number).filter(Number.isFinite);
		for (let i = 0; i < ids.length; i += 95) {
			await orm(c).update(email).set({ unread })
				.where(and(eq(email.userId, userId), eq(email.type, emailConst.type.RECEIVE), inArray(email.emailId, ids.slice(i, i + 95)))).run();
		}
	}
};

function escapeHtml(s) {
	return String(s ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

// D1 存的时间是 UTC，转北京时间显示
function toCST(s) {
	if (!s) return '';
	const d = new Date(String(s).replace(' ', 'T') + 'Z');
	if (isNaN(d.getTime())) return String(s);
	return new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

function nowCST() {
	return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

function buildForwardFailNotice(address, rows, error, verifyAction) {
	const list = (rows || []).slice(0, 5);
	const more = (rows || []).length - list.length;
	const errText = String(error?.message || error || '未知错误').slice(0, 200);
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
