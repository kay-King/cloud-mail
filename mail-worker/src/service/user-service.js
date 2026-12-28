import cache from '../infra/cache';
import BizError from '../error/biz-error';
import accountService from './account-service';
import orm from '../entity/orm';
import user from '../entity/user';
import email from '../entity/email';
import { star } from '../entity/star';
import account from '../entity/account';
import role from '../entity/role';
import { and, asc, count, desc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import { emailConst, isDel, roleConst, settingConst, userConst } from '../const/entity-const';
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
import userContext from '../security/user-context';

const userService = {

	async loginUserInfo(c, userId) {
		const db = orm(c);
		// D1 batch 按列名返回结果，关联查询中的同名字段需要不同的别名。
		const profile = db.select({
			userId: sql`${user.userId}`.as('profile_id'),
			email: sql`${user.email}`.as('profile_email'),
			sendCount: sql`${user.sendCount}`.as('profile_send_count'),
			type: user.type,
			account,
			role: {
				...getTableColumns(role),
				name: sql`${role.name}`.as('role_name'),
				createTime: sql`${role.createTime}`.as('role_create_time'),
				sort: sql`${role.sort}`.as('role_sort'),
				userId: sql`${role.userId}`.as('role_user_id')
			}
		}).from(user)
			.leftJoin(account, sql`${account.email} COLLATE NOCASE = ${user.email}`)
			.leftJoin(role, eq(role.roleId, user.type))
			.where(and(eq(user.userId, userId), eq(user.isDel, isDel.NORMAL)))
			.limit(1);

		const [[info], perms] = await db.batch([profile, permService.userPermKeysQuery(db, userId)]);
		if (!info?.account) {
			throw new BizError(t('authExpired'), 401);
		}

		const isAdmin = info.email === c.env.admin;
		return {
			...info,
			name: info.account.name,
			permKeys: isAdmin ? ['*'] : perms.map(perm => perm.permKey),
			role: isAdmin ? constant.ADMIN_ROLE : info.role,
			type: isAdmin ? 0 : info.type
		};
	},

	async resetPassword(c, params, userId) {

		const { password } = params;

		if (password.length < 6) {
			throw new BizError(t('pwdMinLength'));
		}
		const { salt, hash } = await cryptoUtils.hashPassword(password);
		await orm(c).update(user).set({ password: hash, salt: salt }).where(eq(user.userId, userId)).run();

		// 个人设置改密：会话列表只留当前 uuid，其它设备下线。管理员改别人密码不走这里。
		if (userContext.getUserId(c) !== userId) {
			return;
		}

		const sessionToken = await userContext.getToken(c);
		const authInfo = await cache(c).get(KvConst.AUTH_INFO + userId, { type: 'json' });
		if (!authInfo) {
			return;
		}
		authInfo.tokens = sessionToken ? [sessionToken] : [];
		await cache(c).put(KvConst.AUTH_INFO + userId, JSON.stringify(authInfo), { expirationTtl: constant.TOKEN_EXPIRE });
	},

	// 个人黑名单读值：与全局黑名单同一套三字段（发件人/标题/内容，逗号分隔关键词）
	async getSpamBlocklist(c, userId) {
		const row = await this.selectById(c, userId);
		let parsed = {};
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
	async setSpamBlocklist(c, params, userId) {
		const { blackFrom = '', blackSubject = '', blackContent = '' } = params || {};
		await orm(c).update(user).set({
			spamBlocklist: JSON.stringify({ blackFrom, blackSubject, blackContent })
		}).where(eq(user.userId, userId)).run();
	},

	// 侧边栏自定义：个人区 9 个条目，收件箱与设置必须显示，其余 7 个可隐藏，9 个都能调顺序
	// 星标与垃圾箱还可以选「有未读时显示」（只有这两个视图有未读概念）
	// 配置存 user.sidebar_config：{ hidden: [...], order: [...], showIfUnread: [...] }
	sidebarDefaultOrder: ['email', 'send', 'draft', 'star', 'spam', 'trash', 'attachments', 'contacts', 'setting'],
	sidebarHideable: ['send', 'draft', 'star', 'spam', 'trash', 'attachments', 'contacts'],
	sidebarUnreadKeys: ['star', 'spam'],

	normalizeSidebarConfig(config) {
		const parsed = config || {};
		// 有未读时显示只认星标与垃圾箱
		const showIfUnread = Array.isArray(parsed.showIfUnread)
			? [...new Set(parsed.showIfUnread)].filter(key => this.sidebarUnreadKeys.includes(key))
			: [];
		// hidden 只认可隐藏的 7 个，收件箱/设置写进来也强制踢掉；与 showIfUnread 互斥
		const hidden = Array.isArray(parsed.hidden)
			? [...new Set(parsed.hidden)].filter(key => this.sidebarHideable.includes(key) && !showIfUnread.includes(key))
			: [];
		// order 只认 9 个已知条目，缺的按默认顺序补到末尾（以后新增条目也不会丢）
		const order = [];
		if (Array.isArray(parsed.order)) {
			for (const key of parsed.order) {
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
	async getSidebarUnread(c, userId) {
		const spamRow = await orm(c).select({ count: count() }).from(email).where(and(
			eq(email.userId, userId),
			eq(email.isDel, isDel.NORMAL),
			eq(email.isSpam, 1),
			eq(email.unread, emailConst.unread.UNREAD)
		)).get();
		const starRow = await orm(c).select({ count: count() }).from(email)
			.innerJoin(star, and(eq(star.emailId, email.emailId), eq(star.userId, userId)))
			.where(and(
				eq(email.userId, userId),
				eq(email.isDel, isDel.NORMAL),
				eq(email.isSpam, 0),
				eq(email.unread, emailConst.unread.UNREAD)
			)).get();
		// 收件箱未读：收到的、没删、非垃圾、未读、没进文件夹（跟收件箱列表同一个过滤条件），供侧边栏数字角标用
		const inboxRow = await orm(c).select({ count: count() }).from(email).where(and(
			eq(email.userId, userId),
			eq(email.type, emailConst.type.RECEIVE),
			eq(email.isDel, isDel.NORMAL),
			eq(email.isSpam, 0),
			eq(email.folderId, 0),
			eq(email.unread, emailConst.unread.UNREAD)
		)).get();
		return { star: starRow?.count || 0, spam: spamRow?.count || 0, inbox: inboxRow?.count || 0 };
	},

	async getSidebarConfig(c, userId) {
		const row = await this.selectById(c, userId);
		let parsed = {};
		try {
			parsed = JSON.parse(row?.sidebarConfig || '{}');
		} catch {
			parsed = {};
		}
		return this.normalizeSidebarConfig(parsed);
	},

	// 侧边栏保存：只改自己的，读写同一套 normalize（脏数据进库前先洗干净）
	async setSidebarConfig(c, params, userId) {
		const normalized = this.normalizeSidebarConfig(params || {});
		await orm(c).update(user).set({
			sidebarConfig: JSON.stringify(normalized)
		}).where(eq(user.userId, userId)).run();
		return normalized;
	},

	selectByEmail(c, email) {
		return orm(c).select().from(user).where(
			and(
				sql`${user.email} COLLATE NOCASE = ${email}`,
				eq(user.isDel, isDel.NORMAL)))
			.get();
	},

	// 用户、可选的 OAuth 绑定和主邮箱在同一个 D1 批次中提交。
	async createUserAccount(c, params, binding = null) {
		const db = orm(c);
		const ip = reqUtils.getIp(c);
		const userId = sql`last_insert_rowid()`;
		const statements = [
			db.insert(user).values({
				...params, ...reqUtils.getUserAgent(c),
				createIp: ip, activeIp: ip, activeTime: sql`CURRENT_TIMESTAMP`
			}).returning({ userId: user.userId })
		];

		// UPDATE 保留刚插入的用户 ID，并防止并发请求覆盖已有绑定。
		if (binding) {
			statements.push(db.update(oauth).set({ userId }).where(and(
				eq(oauth.oauthId, binding.oauthId),
				eq(oauth.oauthUserId, binding.oauthUserId),
				eq(oauth.userId, 0)
			)));
		}

		// OAuth 更新零行时，利用 account.user_id 的非空约束让 D1 回滚整个批次。
		statements.push(db.insert(account).values({
			email: params.email,
			name: emailUtils.getName(params.email),
			userId: binding ? sql`CASE WHEN changes() = 1 THEN ${userId} END` : userId
		}));

		try {
			const [[created]] = await db.batch(statements);
			return created.userId;
		} catch (error) {
			if (binding && error.message?.includes('NOT NULL constraint failed: account.user_id')) {
				throw new BizError(t('authExpired'));
			}
			throw error;
		}
	},

	selectByEmailIncludeDel(c, email) {
		return orm(c).select().from(user).where(sql`${user.email} COLLATE NOCASE = ${email}`).get();
	},

	selectByIdIncludeDel(c, userId) {
		return orm(c).select().from(user).where(eq(user.userId, userId)).get();
	},

	selectById(c, userId) {
		return orm(c).select().from(user).where(
			and(
				eq(user.userId, userId),
				eq(user.isDel, isDel.NORMAL)))
			.get();
	},

	async delete(c, userId) {
		const { syncDelete } = await settingService.query(c);
		if (syncDelete === settingConst.syncDelete.OPEN) {
			await this.physicsDelete(c, { userIds: String(userId) });
			await cache(c).delete(KvConst.AUTH_INFO + userId)
			return;
		}
		await orm(c).update(user).set({ isDel: isDel.DELETE }).where(eq(user.userId, userId)).run();
		await cache(c).delete(KvConst.AUTH_INFO + userId)
	},

	async physicsDelete(c, params) {
		let { userIds } = params;
		userIds = userIds.split(',').map(Number);
		await starService.removeByUserIds(c, userIds);
		await accountService.physicsDeleteByUserIds(c, userIds);
		const db = orm(c);
		await oauthService.deleteByUserIds(c, userIds);

		// 最后一起删除邮箱账号和用户，避免用户删除失败时邮箱地址已被释放。
		await db.batch([
			db.delete(account).where(inArray(account.userId, userIds)),
			db.delete(user).where(inArray(user.userId, userIds))
		]);
	},

	async list(c, params) {

		let { num, size, email, timeSort, status } = params;

		size = Number(size);
		num = Number(num);
		timeSort = Number(timeSort);
		params.isDel = Number(params.isDel);

		if (isNaN(size)) {
			size = 50;
		}

		if (isNaN(num)) {
			num = 1;
		}

		if (size > 50) {
			size = 50;
		}

		num = (num - 1) * size;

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


		const db = orm(c);
		const query = db.select({
			...user,
			username: oauth.username,
			trustLevel: oauth.trustLevel,
			avatar: oauth.avatar,
			name: oauth.name,
			platform: oauth.platform
		}).from(user).leftJoin(oauth, eq(oauth.userId, user.userId))
			.where(and(...conditions));


		if (timeSort) {
			query.orderBy(asc(user.userId));
		} else {
			query.orderBy(desc(user.userId));
		}

		const [list, [{ total }]] = await db.batch([
			query.limit(size).offset(num),
			db.select({ total: count() }).from(user).where(and(...conditions))
		]);
		if (!list.length) return { list, total };

		const userIds = list.map(user => user.userId);

		const types = [...new Set(list.map(user => user.type))];

		const [emailCounts, delEmailCounts, sendCounts, delSendCounts, accountCounts, delAccountCounts, roleList] = await db.batch([
			emailService.userEmailCountQuery(db, userIds, emailConst.type.RECEIVE),
			emailService.userEmailCountQuery(db, userIds, emailConst.type.RECEIVE, emailConst.TRASH),
			emailService.userEmailCountQuery(db, userIds, emailConst.type.SEND),
			emailService.userEmailCountQuery(db, userIds, emailConst.type.SEND, emailConst.TRASH),
			accountService.userAccountCountQuery(db, userIds),
			accountService.userAccountCountQuery(db, userIds, isDel.DELETE),
			roleService.rolesWithPermissionQuery(db, types, 'email:send')
		]);

		const receiveMap = Object.fromEntries(emailCounts.map(item => [item.userId, item.count]));
		const sendMap = Object.fromEntries(sendCounts.map(item => [item.userId, item.count]));
		const accountMap = Object.fromEntries(accountCounts.map(item => [item.userId, item.count]));

		const delReceiveMap = Object.fromEntries(delEmailCounts.map(item => [item.userId, item.count]));
		const delSendMap = Object.fromEntries(delSendCounts.map(item => [item.userId, item.count]));
		const delAccountMap = Object.fromEntries(delAccountCounts.map(item => [item.userId, item.count]));

		for (const user of list) {

			const userId = user.userId;

			user.receiveEmailCount = receiveMap[userId] || 0;
			user.sendEmailCount = sendMap[userId] || 0;
			user.accountCount = accountMap[userId] || 0;

			user.delReceiveEmailCount = delReceiveMap[userId] || 0;
			user.delSendEmailCount = delSendMap[userId] || 0;
			user.delAccountCount = delAccountMap[userId] || 0;

			const roleIndex = roleList.findIndex(roleRow => user.type === roleRow.roleId);
			let sendAction = {};

			if (roleIndex > -1) {
				sendAction.sendType = roleList[roleIndex].sendType;
				sendAction.sendCount = roleList[roleIndex].sendCount;
				sendAction.hasPerm = true;
			} else {
				sendAction.hasPerm = false;
			}

			if (user.email === c.env.admin) {
				sendAction.sendType = constant.ADMIN_ROLE.sendType;
				sendAction.sendCount = constant.ADMIN_ROLE.sendCount;
				sendAction.hasPerm = true;
				user.type = 0
			}

			user.sendAction = sendAction;
		}

		return { list, total };
	},

	async updateUserInfo(c, userId) {
		const activeIp = reqUtils.getIp(c);

		const {os, browser, device} = reqUtils.getUserAgent(c);

		const params = {
			os,
			browser,
			device,
			activeIp,
			activeTime: dayjs().format('YYYY-MM-DD HH:mm:ss')
		};

		await orm(c)
			.update(user)
			.set(params)
			.where(eq(user.userId, userId))
			.run();
	},

	async setPwd(c, params) {

		const { password, userId } = params;
		await this.resetPassword(c, { password }, userId);
		await cache(c).delete(KvConst.AUTH_INFO + userId);
	},

	async setStatus(c, params) {

		const { status, userId } = params;

		await orm(c)
			.update(user)
			.set({ status })
			.where(eq(user.userId, userId))
			.run();

		if (status === userConst.status.BAN) {
			await cache(c).delete(KvConst.AUTH_INFO + userId);
		}
	},

	async setType(c, params) {

		const { type, userId } = params;

		const roleRow = await roleService.selectById(c, type);

		if (!roleRow) {
			throw new BizError(t('roleNotExist'));
		}

		await orm(c)
			.update(user)
			.set({ type })
			.where(eq(user.userId, userId))
			.run();

	},

	async incrUserSendCount(c, quantity, userId) {
		await orm(c).update(user).set({
			sendCount: sql`${user.sendCount}
	  +
	  ${quantity}`
		}).where(eq(user.userId, userId)).run();
	},

	async updateAllUserType(c, type, curType) {
		await orm(c)
			.update(user)
			.set({ type })
			.where(eq(user.type, curType))
			.run();
	},

	async initAdmin(c) {
		const email = c.env.admin;
		const password = c.env.password;

		if (!email || !password) {
			return;
		}

		const exist = await userService.selectByEmailIncludeDel(c, email);
		if (exist) return email;

		const role = await roleService.selectDefaultRole(c);
		const { salt, hash } = await cryptoUtils.hashPassword(password);
		const ip = c.req ? reqUtils.getIp(c) : 'Unknown';
		const { os, browser, device } = c.req ? reqUtils.getUserAgent(c) : { os: '', browser: '', device: 'Desktop' };
		const db = orm(c);

		// 并发初始化时，只有实际创建管理员的请求会同时创建邮箱。
		await db.batch([
			db.insert(user).values({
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
			db.insert(account).select(db.select({
				accountId: sql`NULL`,
				email: sql`${email}`,
				name: sql`${emailUtils.getName(email)}`,
				status: sql`${account.status.default}`,
				latestEmailTime: sql`NULL`,
				createTime: account.createTime.default,
				userId: sql`last_insert_rowid()`,
				allReceive: sql`${account.allReceive.default}`,
				sort: sql`${account.sort.default}`,
				isDel: sql`${account.isDel.default}`
			}).from(sql`(SELECT 1)`).where(sql`changes() = 1`))
		]);
		return email;
	},

	async add(c, params) {

		let { email, type, password } = params;

		if (!c.env.domain.includes(emailUtils.getDomain(email))) {
			throw new BizError(t('notEmailDomain'));
		}

		if (password.length < 6) {
			throw new BizError(t('pwdMinLength'));
		}

		const accountRow = await accountService.selectByEmailIncludeDel(c, email);

		if (accountRow && accountRow.isDel === isDel.DELETE) {
			throw new BizError(t('isDelUser'));
		}

		if (accountRow) {
			throw new BizError(t('isRegAccount'));
		}

		let role;
		if (type === undefined) {
			role = await roleService.selectDefaultRole(c);
			type = role?.roleId;
		} else {
			role = await roleService.selectById(c, type);
		}

		if (!role) {
			throw new BizError(t('roleNotExist'));
		}

		const { salt, hash } = await saltHashUtils.hashPassword(password);

		await userService.createUserAccount(c, { email, password: hash, salt, type });
	},

	async resetDaySendCount(c) {
		// 仅 UTC 0 点执行，便于配合每小时 cron
		if (new Date().getUTCHours() !== 0) {
			return;
		}
		const roleList = await roleService.selectByIdsAndSendType(c, 'email:send', roleConst.sendType.DAY);
		const roleIds = roleList.map(action => action.roleId);
		await orm(c).update(user).set({ sendCount: 0 }).where(inArray(user.type, roleIds)).run();
	},

	async resetSendCount(c, params) {
		await orm(c).update(user).set({ sendCount: 0 }).where(eq(user.userId, params.userId)).run();
	},

	async restore(c, params) {
		const { userId, type } = params
		await orm(c)
			.update(user)
			.set({ isDel: isDel.NORMAL })
			.where(eq(user.userId, userId))
			.run();
		const userRow = await this.selectById(c, userId);
		await accountService.restoreByEmail(c, userRow.email);

		if (type) {
			await emailService.restoreByUserId(c, userId);
			await accountService.restoreByUserId(c, userId);
		}

	},

	listByRegKeyId(c, regKeyId) {
		return orm(c)
			.select({email: user.email,createTime: user.createTime})
			.from(user)
			.where(eq(user.regKeyId, regKeyId))
			.orderBy(desc(user.userId))
			.all();
	}
};

export default userService;
