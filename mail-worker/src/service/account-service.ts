import { db, env } from '../hono/context';
import type { RunnableQuery } from 'drizzle-orm/runnable-query';
import type { UserCountRow } from '../entity/row/user';
import type { PageVo } from '../entity/vo/common';
import type { Account, AccountInto } from '../entity/account';
import type { AccountAddDto, AccountListDto, UserAccountsDto, AccountIdDto, AccountNameDto } from '../entity/dto/account';
import type { AccountVo } from '../entity/vo/account';
import BizError from '../error/biz-error';
import verifyUtils from '../utils/verify-utils';
import emailUtils from '../utils/email-utils';
import userService from './user-service';
import emailService from './email-service';
import account from '../entity/account';
import { folder } from '../entity/folder';
import { and, asc, eq, gt, inArray, count, sql, ne, or, lt, desc } from 'drizzle-orm';
import {accountConst, isDel, settingConst} from '../const/entity-const';
import settingService from './setting-service';
import turnstileService from './turnstile-service';
import roleService from './role-service';
import { t } from '../i18n/i18n';
import verifyRecordService from './verify-record-service';

// 邮箱账号。

const accountService = {

	// 新增并返回验证状态。
	async add(params: AccountAddDto, userId: number): Promise<AccountVo> {

		const setting = await settingService.query();
		const { addEmailVerify, addVerifyCount } = settingService.verifyConfig(setting);
		const { minEmailPrefix } = settingService.emailPrefixConfig(setting);
		const { addEmail, manyEmail, emailPrefixFilter } = setting;

		let { email, token } = params;


		if (!(addEmail === settingConst.addEmail.OPEN && manyEmail === settingConst.manyEmail.OPEN)) {
			throw new BizError(t('addAccountDisabled'));
		}


		if (!email) {
			throw new BizError(t('emptyEmail'));
		}

		if (!verifyUtils.isEmail(email)) {
			throw new BizError(t('notEmail'));
		}

		if (!env().domain.includes(emailUtils.getDomain(email))) {
			throw new BizError(t('notExistDomain'));
		}

		if (emailUtils.getName(email).length < minEmailPrefix) {
			throw new BizError(t('minEmailPrefix', { msg: minEmailPrefix } ));
		}

		if (emailPrefixFilter.some((content: string) => emailUtils.getName(email).includes(content))) {
			throw new BizError(t('banEmailPrefix'));
		}

		let accountRow = await this.selectByEmailIncludeDel(email);

		if (accountRow && accountRow.isDel === isDel.DELETE) {
			throw new BizError(t('isDelAccount'));
		}

		if (accountRow) {
			throw new BizError(t('isRegAccount'));
		}

		if (email.includes('+')) {
			const baseEmail = emailUtils.getBaseEmail(email);
			const baseAccount = await this.selectByEmailIncludeDel(baseEmail);
			if (!baseAccount || baseAccount.userId !== userId) {
				throw new BizError(t('notOwner'));
			}
		}

		const userRow = await userService.selectById(userId);

		if (!userRow) {
			throw new BizError(t('notExist'));
		}

		const roleRow = await roleService.selectById(userRow.type);

		if (userRow.email !== env().admin) {

			if (!roleRow) {
				throw new BizError(t('roleNotExist'));
			}

			if (roleRow.accountCount && roleRow.accountCount > 0) {
				const userAccountCount = await accountService.countUserAccount(userId)

				if (userAccountCount >= roleRow.accountCount) {
					throw new BizError(t('accountLimit'), 403);
				}

			}

			if(!roleService.hasAvailDomainPerm(roleRow.availDomain, email)) {
				throw new BizError(t('noDomainPermAdd'),403)
			}

		}

		let addVerifyOpen = false

		if (addEmailVerify === settingConst.addEmailVerify.OPEN) {
			addVerifyOpen = true
			await turnstileService.verify(token);
		}

		if (addEmailVerify === settingConst.addEmailVerify.COUNT) {
			addVerifyOpen = await verifyRecordService.isOpenAddVerify(addVerifyCount);
			if (addVerifyOpen) {
				await turnstileService.verify(token)
			}
		}


		accountRow = await db().insert(account).values({ email: email, userId, name: emailUtils.getName(email) }).returning().get();

		if (addEmailVerify === settingConst.addEmailVerify.COUNT && !addVerifyOpen) {
			const row = await verifyRecordService.increaseAddCount();
			addVerifyOpen = row.count >= addVerifyCount
		}

		return { ...accountRow, addVerifyOpen };
	},

	// 按地址查询账号，包含已删除项。
	selectByEmailIncludeDel(email: string): Promise<Account | undefined> {
		return db().select().from(account).where(sql`${account.email} COLLATE NOCASE = ${email}`).get();
	},

	// 按游标列出邮箱。
	list(params: AccountListDto, userId: number): Promise<Account[]> {

		const { accountId, size, lastSort } = params;
		return db().select().from(account).where(
			and(
				eq(account.userId, userId),
				eq(account.isDel, isDel.NORMAL),
					or(
						lt(account.sort, lastSort),
						and(
							eq(account.sort, lastSort),
							gt(account.accountId, accountId)
						)
					))
				)
			.orderBy(desc(account.sort), asc(account.accountId))
			.limit(size)
			.all();
	},

	// 删除当前用户的邮箱。
	async delete(params: AccountIdDto, userId: number): Promise<void> {

		let { accountId } = params;

		const user = await userService.selectById(userId);
		const accountRow = await this.selectById(accountId);

		if (!accountRow || !user) {
			throw new BizError(t('noUserAccount'));
		}
		if (accountRow.email === user.email) {
			throw new BizError(t('delMyAccount'));
		}

		if (accountRow.userId !== user.userId) {
			throw new BizError(t('noUserAccount'));
		}

		const { syncDelete } = await settingService.query();
		if (syncDelete === settingConst.syncDelete.OPEN) {
			await this.physicsDelete({ accountId });
			return;
		}

		await db().update(account).set({ isDel: isDel.DELETE }).where(
			and(eq(account.userId, userId),
				eq(account.accountId, accountId)))
			.run();
	},

	// 查询可用账号。
	selectById(accountId: number): Promise<Account | undefined> {
		return db().select().from(account).where(
			and(eq(account.accountId, accountId),
				eq(account.isDel, isDel.NORMAL)))
			.get();
	},

	// 写入单个账号。
	async insert(params: AccountInto): Promise<void> {
		await db().insert(account).values({ ...params }).returning();
	},

	// 批量写入账号。
	async insertList(list: AccountInto[]): Promise<void> {
		await db().insert(account).values(list).run();
	},

	// 按用户彻底删除关联数据（fork：连带清文件夹行，account 行留给 userService 同批删）。
	async physicsDeleteByUserIds(userIds: number[]): Promise<void> {
		await emailService.physicsDeleteUserIds(userIds);
		// 文件夹按账号分，删用户时连带清掉其账号的文件夹行，别留孤儿（上游 3669d91）
		const rows = await db().select({ accountId: account.accountId }).from(account)
			.where(inArray(account.userId, userIds)).all();
		if (rows.length) {
			await db().delete(folder).where(inArray(folder.accountId, rows.map(r => r.accountId))).run();
		}
		// account 行不在这里删：与 user 行在 userService.physicsDelete 最后同批删除，避免用户删失败时邮箱地址已被释放（上游 11d3dee）
	},

	// 构建各用户的邮箱数量查询。
	userAccountCountQuery(userIds: number[], del: number = isDel.NORMAL): RunnableQuery<UserCountRow[], 'sqlite'> {
		return db()
			.select({
				userId: account.userId,
				count: count(account.accountId)
			})
			.from(account)
			.where(and(
				inArray(account.userId, userIds),
				eq(account.isDel, del)
			))
			.groupBy(account.userId);
	},

	// 统计用户可用邮箱。
	async countUserAccount(userId: number): Promise<number> {
		const [{ num }] = await db().select({num: count()}).from(account).where(and(eq(account.userId, userId),eq(account.isDel, isDel.NORMAL))).all();
		return num;
	},

	// 按地址恢复邮箱。
	async restoreByEmail(email: string): Promise<void> {
		await db().update(account).set({isDel: isDel.NORMAL}).where(sql`${account.email} COLLATE NOCASE = ${email}`).run();
	},

	// 恢复用户邮箱。
	async restoreByUserId(userId: number): Promise<void> {
		await db().update(account).set({isDel: isDel.NORMAL}).where(eq(account.userId, userId)).run();
	},

	// 设置邮箱转发（fork 独有）。
	async setForward(params: { accountId: number; forwardEmail?: string; forwardStatus?: number; forwardRuleFrom?: string; forwardRuleSubject?: string; applyToAll?: boolean }, userId: number): Promise<{ verifyStatus: string; appliedCount: number }> {
		const { accountId, forwardEmail, forwardStatus, forwardRuleFrom, forwardRuleSubject, applyToAll } = params;
		const accountRow = await this.selectById(accountId);
		if (!accountRow || accountRow.userId !== userId) {
			throw new BizError(t('noUserAccount'));
		}
		const status = Number(forwardStatus) === settingConst.forwardStatus.OPEN
			? settingConst.forwardStatus.OPEN : settingConst.forwardStatus.CLOSE;
		// 转发目标支持逗号分隔多地址（中英文逗号都接受，与前端及转发循环一致）；存前统一成英文逗号
		const targets = (forwardEmail || '').split(/[,，]/).map(s => s.trim()).filter(Boolean);
		let target = targets.join(',');
		if (status === settingConst.forwardStatus.OPEN) {
			if (targets.length === 0 || targets.some(e => !verifyUtils.isEmail(e))) {
				throw new BizError(t('notEmail'));
			}
		} else if (targets.length === 0 || targets.some(e => !verifyUtils.isEmail(e))) {
			// 关掉时也保留目标地址：没提交有效地址就保留原来存的，下次打开不用重填
			target = accountRow.forwardEmail || '';
		}
		// 转发规则：发件人/主题关键词，空 = 不限制；开关关掉时规则保留，下次打开不用重填
		const ruleFrom = (forwardRuleFrom || '').trim();
		const ruleSubject = (forwardRuleSubject || '').trim();
		if (ruleFrom.length > 500 || ruleSubject.length > 500) {
			throw new BizError(t('forwardRuleTooLong'));
		}
		const forwardValues = { forwardEmail: target, forwardStatus: status, forwardRuleFrom: ruleFrom, forwardRuleSubject: ruleSubject };
		await db().update(account).set(forwardValues)
			.where(and(eq(account.userId, userId), eq(account.accountId, accountId))).run();
		// 批量应用：只在开启转发时，把同一套转发设置同步到该用户名下其他未删除的邮箱
		let appliedCount = 1;
		if (applyToAll && status === settingConst.forwardStatus.OPEN) {
			const others = await db().select({ accountId: account.accountId }).from(account)
				.where(and(eq(account.userId, userId), ne(account.accountId, accountId), eq(account.isDel, isDel.NORMAL))).all();
			if (others.length > 0) {
				await db().update(account).set(forwardValues)
					.where(and(eq(account.userId, userId), ne(account.accountId, accountId), eq(account.isDel, isDel.NORMAL))).run();
				appliedCount += others.length;
			}
		}
		// 保存时就自动把目标地址加进 Cloudflare（CF 会自动发验证邮件），不用等到转发失败才加；
		// 加不上也不影响保存，失败时由转发失败提醒兜底重试
		if (status !== settingConst.forwardStatus.OPEN) {
			return { verifyStatus: 'off', appliedCount };
		}
		const bindings = env() as unknown as Record<string, unknown>;
		if (!bindings.cf_routing_token || !bindings.cf_account_id) {
			return { verifyStatus: 'no-token', appliedCount };
		}
		return { verifyStatus: await emailService.ensureDestinationVerified(target), appliedCount };
	},

	// 更改显示名称。
	async setName(params: AccountNameDto, userId: number): Promise<void> {
		const { name, accountId } = params
		if (name.length > 30) {
			throw new BizError(t('usernameLengthLimit'));
		}
		await db().update(account).set({name}).where(and(eq(account.userId, userId),eq(account.accountId, accountId))).run();
	},

	// 分页查询用户的附属邮箱。
	async allAccount(params: UserAccountsDto): Promise<PageVo<Account>> {

		const { userId, num, size } = params;
		const offset = (num - 1) * size;

		const userRow = await userService.selectByIdIncludeDel(userId);
		if (!userRow) {
			throw new BizError(t('notExist'));
		}

		const filter = and(eq(account.userId, userId), ne(account.email, userRow.email));
		const list = await db().select().from(account).where(filter).limit(size).offset(offset);
		const [{ total }] = await db().select({ total: count() }).from(account).where(filter).all();

		return { list, total }
	},

	// 彻底删除邮箱及关联数据。
	async physicsDelete(params: AccountIdDto): Promise<void> {
		const { accountId } = params
		await emailService.physicsDeleteByAccountId(accountId)
		await db().delete(folder).where(eq(folder.accountId, accountId)).run();
		await db().delete(account).where(eq(account.accountId, accountId)).run();
	},

	// 切换收取全部邮件。
	async setAllReceive(params: AccountIdDto, userId: number): Promise<void> {
		const { accountId } = params;
		const accountRow = await this.selectById(accountId);
		if (!accountRow || accountRow.userId !== userId) {
			return;
		}
		await db().update(account).set({ allReceive: accountConst.allReceive.CLOSE }).where(eq(account.userId, userId)).run();
		await db().update(account).set({ allReceive: accountRow.allReceive ? 0 : 1 }).where(eq(account.accountId, accountId)).run();
	},

	// 置顶邮箱。
	async setAsTop(params: AccountIdDto, userId: number): Promise<void> {
		const { accountId } = params;
		const userRow = await userService.selectById(userId);
		if (!userRow) {
			throw new BizError(t('notExist'));
		}
		const mainAccountRow = await accountService.selectByEmailIncludeDel(userRow.email);
		if (!mainAccountRow) {
			throw new BizError(t('noUserAccount'));
		}
		let mainSort = mainAccountRow.sort === 0 ? 2 : mainAccountRow.sort + 1;
		await db().update(account).set({ sort: mainSort }).where(eq(account.accountId, mainAccountRow.accountId)).run();
		await db().update(account).set({ sort: mainSort - 1 }).where(and(eq(account.accountId, accountId),eq(account.userId,userId))).run();
	}
};

export default accountService;
