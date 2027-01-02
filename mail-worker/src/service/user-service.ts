import { db, env, request } from '../hono/context';
import jwtUtils from '../utils/jwt-utils';
import type { SelectResultFields as InferRow } from 'drizzle-orm/query-builders/select.types';
import { userListRow, regKeyUserRow } from '../entity/row/user';
import type { Role } from '../entity/role';
import type { BatchItem } from 'drizzle-orm/batch';
import type { OAuth } from '../entity/oauth';
import type { User, UserInto } from '../entity/user';
import type {
	UserAddDto,
	UserPasswordDto,
	UserSetPasswordDto,
	UserStatusDto,
	UserTypeDto,
	UserRestoreDto,
	UserIdDto,
	UserDeleteDto,
	UserListDto
} from '../entity/dto/user';
import type { PageVo } from '../entity/vo/common';
import type { UserInfoVo, UserVo } from '../entity/vo/user';
import cache from '../infra/cache';
import BizError from '../error/biz-error';
import accountService from './account-service';
import user from '../entity/user';
import account from '../entity/account';
import role from '../entity/role';
import email from '../entity/email';
import { star } from '../entity/star';
import { and, asc, count, desc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import { emailConst, isDel, roleConst, settingConst, timeSortConst, userConst } from '../const/entity-const';
import KvConst from '../const/kv-const';
import cryptoUtils from '../utils/crypto-utils';
import emailService from './email-service';
import dayjs from 'dayjs';
import permService from './perm-service';
import roleService from './role-service';
import emailUtils from '../utils/email-utils';
import saltHashUtils from '../utils/crypto-utils';
import constant from '../const/constant';
import { t } from '../i18n/i18n'
import reqUtils from '../utils/req-utils';
import {oauth} from "../entity/oauth";
import oauthService from "./oauth-service";
import settingService from './setting-service';
import starService from './star-service';

// 用户资料与账号管理。

async function updatePassword(userId: number, password: string): Promise<void> {
	if (password.length < 6) {
		throw new BizError(t('pwdMinLength'));
	}
	const { salt, hash } = await cryptoUtils.hashPassword(password);
	await db().update(user).set({ password: hash, salt: salt }).where(eq(user.userId, userId)).run();
}

const userService = {

	// 查询当前用户、主邮箱和角色。
	async loginUserInfo(userId: number): Promise<UserInfoVo> {
		// D1 batch 按列名返回结果，关联查询中的同名字段需要不同的别名。
		const profile = db().select({
			userId: sql<User['userId']>`${user.userId}`.as('profile_id'),
			email: sql<User['email']>`${user.email}`.as('profile_email'),
			sendCount: sql<User['sendCount']>`${user.sendCount}`.as('profile_send_count'),
			type: user.type,
			account,
			role: {
				...getTableColumns(role),
				name: sql<Role['name']>`${role.name}`.as('role_name'),
				createTime: sql<Role['createTime']>`${role.createTime}`.as('role_create_time'),
				sort: sql<Role['sort']>`${role.sort}`.as('role_sort'),
				userId: sql<Role['userId']>`${role.userId}`.as('role_user_id')
			}
		}).from(user)
			.leftJoin(account, sql`${account.email} COLLATE NOCASE = ${user.email}`)
			.leftJoin(role, eq(role.roleId, user.type))
			.where(and(eq(user.userId, userId), eq(user.isDel, isDel.NORMAL)))
			.limit(1);

		const [[info], perms] = await db().batch([profile, permService.userPermKeysQuery(userId)]);
		if (!info?.account) {
			throw new BizError(t('authExpired'), 401);
		}

		const isAdmin = info.email === env().admin;
		return {
			...info,
			account: info.account,
			name: info.account.name,
			permKeys: isAdmin ? ['*'] : perms.map((perm: { permKey: string }) => perm.permKey),
			role: isAdmin ? constant.ADMIN_ROLE : info.role,
			type: isAdmin ? userConst.type.ADMIN : info.type
		};
	},

	// 修改登录密码并清理其他会话。
	async resetPassword({ password }: UserPasswordDto, userId: number): Promise<void> {
		await updatePassword(userId, password);

		// 个人改密保留当前会话，管理员重置密码则清除全部会话。
		const sessionToken = await jwtUtils.getToken();
		const authInfo = await cache().get(KvConst.AUTH_INFO + userId, { type: 'json' });
		if (!authInfo) {
			return;
		}
		authInfo.tokens = sessionToken ? [sessionToken] : [];
		await cache().put(KvConst.AUTH_INFO + userId, JSON.stringify(authInfo), { expirationTtl: constant.TOKEN_EXPIRE });
	},

	// 按登录邮箱查找用户。

	// 个人黑名单读值：与全局黑名单同一套三字段（发件人/标题/内容，逗号分隔关键词）
	async getSpamBlocklist(userId: number): Promise<{ blackFrom: string; blackSubject: string; blackContent: string }> {
		const row = await this.selectById(userId);
		let parsed: Record<string, string> = {};
		try {
			parsed = JSON.parse(row?.spamBlocklist || '{}');
		} catch {
			parsed = {};
		}
		return {
			blackFrom: parsed.blackFrom || '',
			blackSubject: parsed.blackSubject || '',
			blackContent: parsed.blackContent || ''
		};
	},

	// 个人黑名单保存：只改自己的，三字段全量替换
	async setSpamBlocklist(params: { blackFrom?: string; blackSubject?: string; blackContent?: string } | null, userId: number): Promise<void> {
		const { blackFrom = '', blackSubject = '', blackContent = '' } = params || {};
		await db().update(user).set({
			spamBlocklist: JSON.stringify({ blackFrom, blackSubject, blackContent })
		}).where(eq(user.userId, userId)).run();
	},

	// 侧边栏自定义：个人区 9 个条目，收件箱与设置必须显示，其余 7 个可隐藏，9 个都能调顺序
	// 星标与垃圾箱还可以选「有未读时显示」（只有这两个视图有未读概念）
	// 配置存 user.sidebar_config：{ hidden: [...], order: [...], showIfUnread: [...] }
	sidebarDefaultOrder: ['email', 'send', 'draft', 'star', 'spam', 'trash', 'attachments', 'contacts', 'setting'] as string[],
	sidebarHideable: ['send', 'draft', 'star', 'spam', 'trash', 'attachments', 'contacts'] as string[],
	sidebarUnreadKeys: ['star', 'spam'] as string[],

	normalizeSidebarConfig(config: { hidden?: unknown; order?: unknown; showIfUnread?: unknown } | null): { hidden: string[]; order: string[]; showIfUnread: string[] } {
		const parsed = config || {};
		// 有未读时显示只认星标与垃圾箱
		const showIfUnread = Array.isArray(parsed.showIfUnread)
			? [...new Set(parsed.showIfUnread as string[])].filter(key => this.sidebarUnreadKeys.includes(key))
			: [];
		// hidden 只认可隐藏的 7 个，收件箱/设置写进来也强制踢掉；与 showIfUnread 互斥
		const hidden = Array.isArray(parsed.hidden)
			? [...new Set(parsed.hidden as string[])].filter(key => this.sidebarHideable.includes(key) && !showIfUnread.includes(key))
			: [];
		// order 只认 9 个已知条目，缺的按默认顺序补到末尾（以后新增条目也不会丢）
		const order: string[] = [];
		if (Array.isArray(parsed.order)) {
			for (const key of parsed.order as string[]) {
				if (this.sidebarDefaultOrder.includes(key) && !order.includes(key)) {
					order.push(key);
				}
			}
		}
		for (const key of this.sidebarDefaultOrder) {
			if (!order.includes(key)) {
				order.push(key);
			}
		}
		return { hidden, order, showIfUnread };
	},

	// 侧边栏「有未读时显示」用的未读数（按用户汇总，不分邮箱；星标计数与星标列表同一套过滤：未删、非垃圾）
	async getSidebarUnread(userId: number): Promise<{ star: number; spam: number; inbox: number }> {
		const spamRow = await db().select({ count: count() }).from(email).where(and(
			eq(email.userId, userId),
			eq(email.isDel, isDel.NORMAL),
			eq(email.isSpam, 1),
			eq(email.unread, emailConst.unread.UNREAD)
		)).get();
		const starRow = await db().select({ count: count() }).from(email)
			.innerJoin(star, and(eq(star.emailId, email.emailId), eq(star.userId, userId)))
			.where(and(
				eq(email.userId, userId),
				eq(email.isDel, isDel.NORMAL),
				eq(email.isSpam, 0),
				eq(email.unread, emailConst.unread.UNREAD)
			)).get();
		// 收件箱未读：收到的、没删、非垃圾、未读、没进文件夹（跟收件箱列表同一个过滤条件），供侧边栏数字角标用
		const inboxRow = await db().select({ count: count() }).from(email).where(and(
			eq(email.userId, userId),
			eq(email.type, emailConst.type.RECEIVE),
			eq(email.isDel, isDel.NORMAL),
			eq(email.isSpam, 0),
			eq(email.folderId, 0),
			eq(email.unread, emailConst.unread.UNREAD)
		)).get();
		return { star: starRow?.count || 0, spam: spamRow?.count || 0, inbox: inboxRow?.count || 0 };
	},

	async getSidebarConfig(userId: number): Promise<{ hidden: string[]; order: string[]; showIfUnread: string[] }> {
		const row = await this.selectById(userId);
		let parsed = {};
		try {
			parsed = JSON.parse(row?.sidebarConfig || '{}');
		} catch {
			parsed = {};
		}
		return this.normalizeSidebarConfig(parsed);
	},

	// 侧边栏保存：只改自己的，读写同一套 normalize（脏数据进库前先洗干净）
	async setSidebarConfig(params: { hidden?: unknown; order?: unknown; showIfUnread?: unknown } | null, userId: number): Promise<{ hidden: string[]; order: string[]; showIfUnread: string[] }> {
		const normalized = this.normalizeSidebarConfig(params || {});
		await db().update(user).set({
			sidebarConfig: JSON.stringify(normalized)
		}).where(eq(user.userId, userId)).run();
		return normalized;
	},

	selectByEmail(email: string): Promise<User | undefined> {
		return db().select().from(user).where(
			and(
				sql`${user.email} COLLATE NOCASE = ${email}`,
				eq(user.isDel, isDel.NORMAL)))
			.get();
	},

	// 用户、可选的 OAuth 绑定和主邮箱在同一个 D1 批次中提交。
	async createUserAccount(params: UserInto, binding: OAuth | null = null): Promise<number> {
		const ip = reqUtils.getIp();
		const userId = sql`last_insert_rowid()`;
		const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			db().insert(user).values({
				...params, ...reqUtils.getUserAgent(),
				createIp: ip, activeIp: ip, activeTime: sql`CURRENT_TIMESTAMP`
			}).returning({ userId: user.userId })
		];

		// UPDATE 保留刚插入的用户 ID，并防止并发请求覆盖已有绑定。
		if (binding) {
			if (!binding.oauthUserId) {
				throw new BizError(t('authExpired'));
			}
			statements.push(db().update(oauth).set({ userId }).where(and(
				eq(oauth.oauthId, binding.oauthId),
				eq(oauth.oauthUserId, binding.oauthUserId),
				eq(oauth.userId, 0)
			)));
		}

		// OAuth 更新零行时，利用 account.user_id 的非空约束让 D1 回滚整个批次。
		statements.push(db().insert(account).values({
			email: params.email,
			name: emailUtils.getName(params.email),
			userId: binding ? sql`CASE WHEN changes() = 1 THEN ${userId} END` : userId
		}));

		try {
			const [[created]] = await db().batch(statements);
			return created.userId;
		} catch (error) {
			if (binding && error instanceof Error && error.message?.includes('NOT NULL constraint failed: account.user_id')) {
				throw new BizError(t('authExpired'));
			}
			throw error;
		}
	},

	// 按邮箱查找用户，包含已删除项。
	selectByEmailIncludeDel(email: string): Promise<User | undefined> {
		return db().select().from(user).where(sql`${user.email} COLLATE NOCASE = ${email}`).get();
	},

	// 按 ID 查询用户，包含已删除项。
	selectByIdIncludeDel(userId: number): Promise<User | undefined> {
		return db().select().from(user).where(eq(user.userId, userId)).get();
	},

	// 按 ID 查询可用用户。
	selectById(userId: number): Promise<User | undefined> {
		return db().select().from(user).where(
			and(
				eq(user.userId, userId),
				eq(user.isDel, isDel.NORMAL)))
			.get();
	},

	// 停用并删除个人账号。
	async delete(userId: number): Promise<void> {
		const { syncDelete } = await settingService.query();
		if (syncDelete === settingConst.syncDelete.OPEN) {
			await this.physicsDelete({ userIds: [userId] });
			await cache().delete(KvConst.AUTH_INFO + userId)
			return;
		}
		await db().update(user).set({ isDel: isDel.DELETE }).where(eq(user.userId, userId)).run();
		await cache().delete(KvConst.AUTH_INFO + userId)
	},

	// 批量彻底删除用户。
	async physicsDelete(params: UserDeleteDto): Promise<void> {
		const userIds = params.userIds;
		await starService.removeByUserIds(userIds);
		// fork：文件夹按账号分，删邮件+清文件夹行都在 accountService 里
		await accountService.physicsDeleteByUserIds(userIds);
		await oauthService.deleteByUserIds(userIds);

		// 最后一起删除邮箱账号和用户，避免用户删除失败时邮箱地址已被释放。
		await db().batch([
			db().delete(account).where(inArray(account.userId, userIds)),
			db().delete(user).where(inArray(user.userId, userIds))
		]);
	},

	// 分页查询用户和使用统计。
	async list(params: UserListDto): Promise<PageVo<UserVo>> {

		const { num, size, email, timeSort, status } = params;
		const offset = (num - 1) * size;

		const conditions = [];

		if (status > -1) {
			conditions.push(eq(user.status, status));
			conditions.push(eq(user.isDel, isDel.NORMAL));
		}


		if (email) {
			conditions.push(sql`${user.email} COLLATE NOCASE LIKE ${email + '%'}`);
		}


		if (params.isDel) {
			conditions.push(eq(user.isDel, params.isDel));
		}


		const query = db().select(userListRow).from(user).leftJoin(oauth, eq(oauth.userId, user.userId))
			.where(and(...conditions));


		if (timeSort === timeSortConst.ASC) {
			query.orderBy(asc(user.userId));
		} else {
			query.orderBy(desc(user.userId));
		}

		const [rows, [{ total }]] = await db().batch([
			query.limit(size).offset(offset),
			db().select({ total: count() }).from(user).where(and(...conditions))
		]);
		if (!rows.length) return { list: [], total };

		const userIds = rows.map(user => user.userId);

		const types = [...new Set(rows.map(user => user.type))];

		const [emailCounts, delEmailCounts, sendCounts, delSendCounts, accountCounts, delAccountCounts, roleList] = await db().batch([
			emailService.userEmailCountQuery(userIds, emailConst.type.RECEIVE),
			emailService.userEmailCountQuery(userIds, emailConst.type.RECEIVE, emailConst.TRASH),
			emailService.userEmailCountQuery(userIds, emailConst.type.SEND),
			emailService.userEmailCountQuery(userIds, emailConst.type.SEND, emailConst.TRASH),
			accountService.userAccountCountQuery(userIds),
			accountService.userAccountCountQuery(userIds, isDel.DELETE),
			roleService.rolesWithPermissionQuery(types, 'email:send')
		]);

		const receiveMap = Object.fromEntries(emailCounts.map(item => [item.userId, item.count]));
		const sendMap = Object.fromEntries(sendCounts.map(item => [item.userId, item.count]));
		const accountMap = Object.fromEntries(accountCounts.map(item => [item.userId, item.count]));

		const delReceiveMap = Object.fromEntries(delEmailCounts.map(item => [item.userId, item.count]));
		const delSendMap = Object.fromEntries(delSendCounts.map(item => [item.userId, item.count]));
		const delAccountMap = Object.fromEntries(delAccountCounts.map(item => [item.userId, item.count]));

		const list = rows.map((user): UserVo => {
			const { userId } = user;
			const roleIndex = roleList.findIndex(roleRow => user.type === roleRow.roleId);
			const sendAction: UserVo['sendAction'] = { hasPerm: false };

			if (roleIndex > -1) {
				sendAction.sendType = roleList[roleIndex].sendType;
				sendAction.sendCount = roleList[roleIndex].sendCount;
				sendAction.hasPerm = true;
			}

			if (user.email === env().admin) {
				sendAction.sendType = constant.ADMIN_ROLE.sendType;
				sendAction.sendCount = constant.ADMIN_ROLE.sendCount;
				sendAction.hasPerm = true;
				user.type = userConst.type.ADMIN
			}

			return {
				...user, sendAction,
				receiveEmailCount: receiveMap[userId] || 0,
				sendEmailCount: sendMap[userId] || 0,
				accountCount: accountMap[userId] || 0,
				delReceiveEmailCount: delReceiveMap[userId] || 0,
				delSendEmailCount: delSendMap[userId] || 0,
				delAccountCount: delAccountMap[userId] || 0
			};
		});

		return { list, total };
	},

	// 记录最近登录环境。
	async updateUserInfo(userId: number): Promise<void> {
		const activeIp = reqUtils.getIp();

		const {os, browser, device} = reqUtils.getUserAgent();

		const params = {
			os,
			browser,
			device,
			activeIp,
			activeTime: dayjs().format('YYYY-MM-DD HH:mm:ss')
		};

		await db()
			.update(user)
			.set(params)
			.where(eq(user.userId, userId))
			.run();
	},

	// 管理员重置密码。
	async setPwd(params: UserSetPasswordDto): Promise<void> {

		const { password, userId } = params;
		await updatePassword(userId, password);
		await cache().delete(KvConst.AUTH_INFO + userId);
	},

	// 设置用户状态。
	async setStatus(params: UserStatusDto): Promise<void> {

		const { status, userId } = params;

		await db()
			.update(user)
			.set({ status })
			.where(eq(user.userId, userId))
			.run();

		if (status === userConst.status.BAN) {
			await cache().delete(KvConst.AUTH_INFO + userId);
		}
	},

	// 修改用户角色。
	async setType(params: UserTypeDto): Promise<void> {

		const { type, userId } = params;

		const roleRow = await roleService.selectById(type);

		if (!roleRow) {
			throw new BizError(t('roleNotExist'));
		}

		await db()
			.update(user)
			.set({ type })
			.where(eq(user.userId, userId))
			.run();

	},

	// 增加已发送邮件数量。
	async incrUserSendCount(quantity: number, userId: number): Promise<void> {
		await db().update(user).set({
			sendCount: sql<User['sendCount']>`${user.sendCount}
	  +
	  ${quantity}`
		}).where(eq(user.userId, userId)).run();
	},

	// 批量替换角色。
	async updateAllUserType(type: number, curType: number): Promise<void> {
		await db()
			.update(user)
			.set({ type })
			.where(eq(user.type, curType))
			.run();
	},

	// 初始化管理员和主邮箱。
	async initAdmin(): Promise<string | undefined> {
		const email = env().admin;
		const password = env().password;

		if (!email || !password) {
			return;
		}

		const exist = await userService.selectByEmailIncludeDel(email);
		if (exist) return email;

		const role = await roleService.selectDefaultRole();
		const { salt, hash } = await cryptoUtils.hashPassword(password);
		const ip = request() ? reqUtils.getIp() : 'Unknown';
		const { os, browser, device } = request() ? reqUtils.getUserAgent() : { os: '', browser: '', device: 'Desktop' };

		// 并发初始化时，只有实际创建管理员的请求会同时创建邮箱。
		await db().batch([
			db().insert(user).values({
				email,
				type: role?.roleId || 1,
				password: hash,
				salt,
				activeTime: dayjs().format('YYYY-MM-DD HH:mm:ss'),
				createIp: ip,
				activeIp: ip,
				os,
				browser,
				device
			}).onConflictDoNothing(),
			db().insert(account).select(sql`
				SELECT NULL, ${email}, ${emailUtils.getName(email)}, ${account.status.default}, NULL,
					${account.createTime.default}, last_insert_rowid(), ${account.allReceive.default},
					${account.sort.default}, ${account.isDel.default}
				WHERE changes() = 1`)
		]);
		return email;
	},

	// 管理员创建用户。
	async add(params: UserAddDto): Promise<void> {

		let { email, type, password } = params;

		if (!env().domain.includes(emailUtils.getDomain(email))) {
			throw new BizError(t('notEmailDomain'));
		}

		if (password.length < 6) {
			throw new BizError(t('pwdMinLength'));
		}

		const accountRow = await accountService.selectByEmailIncludeDel(email);

		if (accountRow && accountRow.isDel === isDel.DELETE) {
			throw new BizError(t('isDelUser'));
		}

		if (accountRow) {
			throw new BizError(t('isRegAccount'));
		}

		let role;
		if (type === undefined) {
			role = await roleService.selectDefaultRole();
		} else {
			role = await roleService.selectById(type);
		}

		if (!role) {
			throw new BizError(t('roleNotExist'));
		}

		const { salt, hash } = await saltHashUtils.hashPassword(password);

		await userService.createUserAccount({ email, password: hash, salt, type: role.roleId });
	},

	// 重置每日发件计数。
	async resetDaySendCount(): Promise<void> {
		// 仅 UTC 0 点执行，便于配合每小时 cron
		if (new Date().getUTCHours() !== 0) {
			return;
		}
		const roleList = await roleService.selectByIdsAndSendType('email:send', roleConst.sendType.DAY);
		const roleIds = roleList.map(action => action.roleId);
		await db().update(user).set({ sendCount: '0' }).where(inArray(user.type, roleIds)).run();
	},

	// 重置指定用户发件计数。
	async resetSendCount(params: UserIdDto): Promise<void> {
		await db().update(user).set({ sendCount: '0' }).where(eq(user.userId, params.userId)).run();
	},

	// 恢复用户和邮箱。
	async restore(params: UserRestoreDto): Promise<void> {
		const { userId, type } = params
		await db()
			.update(user)
			.set({ isDel: isDel.NORMAL })
			.where(eq(user.userId, userId))
			.run();
		const userRow = await this.selectById(userId);
		if (!userRow) {
			throw new BizError(t('notExist'));
		}
		await accountService.restoreByEmail(userRow.email);

		if (type === userConst.restoreType.WITH_MAIL) {
			await emailService.restoreByUserId(userId);
			await accountService.restoreByUserId(userId);
		}

	},

	// 查询使用指定注册码的用户。
	listByRegKeyId(regKeyId: number): Promise<InferRow<typeof regKeyUserRow>[]> {
		return db()
			.select(regKeyUserRow)
			.from(user)
			.where(eq(user.regKeyId, regKeyId))
			.orderBy(desc(user.userId))
			.all();
	}
};

export default userService;
