import BizError from '../error/biz-error';
import verifyUtils from '../utils/verify-utils';
import emailUtils from '../utils/email-utils';
import userService from './user-service';
import emailService from './email-service';
import orm from '../entity/orm';
import account from '../entity/account';
import { folder } from '../entity/folder';
import { and, asc, eq, gt, inArray, count, sql, ne, or, lt, desc } from 'drizzle-orm';
import {accountConst, isDel, settingConst} from '../const/entity-const';
import settingService from './setting-service';
import turnstileService from './turnstile-service';
import roleService from './role-service';
import { t } from '../i18n/i18n';
import verifyRecordService from './verify-record-service';

const accountService = {

	async add(c, params, userId) {

		const setting = await settingService.query(c);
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

		if (!c.env.domain.includes(emailUtils.getDomain(email))) {
			throw new BizError(t('notExistDomain'));
		}

		if (emailUtils.getName(email).length < minEmailPrefix) {
			throw new BizError(t('minEmailPrefix', { msg: minEmailPrefix } ));
		}

		if (emailPrefixFilter.some(content => emailUtils.getName(email).includes(content))) {
			throw new BizError(t('banEmailPrefix'));
		}

		let accountRow = await this.selectByEmailIncludeDel(c, email);

		if (accountRow && accountRow.isDel === isDel.DELETE) {
			throw new BizError(t('isDelAccount'));
		}

		if (accountRow) {
			throw new BizError(t('isRegAccount'));
		}

		if (email.includes('+')) {
			const baseEmail = emailUtils.getBaseEmail(email);
			const baseAccount = await this.selectByEmailIncludeDel(c, baseEmail);
			if (!baseAccount || baseAccount.userId !== userId) {
				throw new BizError(t('notOwner'));
			}
		}

		const userRow = await userService.selectById(c, userId);
		const roleRow = await roleService.selectById(c, userRow.type);

		if (userRow.email !== c.env.admin) {

			if (roleRow.accountCount > 0) {
				const userAccountCount = await accountService.countUserAccount(c, userId)
				if(userAccountCount >= roleRow.accountCount) throw new BizError(t('accountLimit'), 403);
			}

			if(!roleService.hasAvailDomainPerm(roleRow.availDomain, email)) {
				throw new BizError(t('noDomainPermAdd'),403)
			}

		}

		let addVerifyOpen = false

		if (addEmailVerify === settingConst.addEmailVerify.OPEN) {
			addVerifyOpen = true
			await turnstileService.verify(c, token);
		}

		if (addEmailVerify === settingConst.addEmailVerify.COUNT) {
			addVerifyOpen = await verifyRecordService.isOpenAddVerify(c, addVerifyCount);
			if (addVerifyOpen) {
				await turnstileService.verify(c,token)
			}
		}


		accountRow = await orm(c).insert(account).values({ email: email, userId: userId, name: emailUtils.getName(email) }).returning().get();

		if (addEmailVerify === settingConst.addEmailVerify.COUNT && !addVerifyOpen) {
			const row = await verifyRecordService.increaseAddCount(c);
			addVerifyOpen = row.count >= addVerifyCount
		}

		accountRow.addVerifyOpen = addVerifyOpen
		return accountRow;
	},

	selectByEmailIncludeDel(c, email) {
		return orm(c).select().from(account).where(sql`${account.email} COLLATE NOCASE = ${email}`).get();
	},

	list(c, params, userId) {

		let { accountId, size, lastSort } = params;

		accountId = Number(accountId);
		size = Number(size);
		lastSort = Number(lastSort);

		if (size > 30) {
			size = 30;
		}

		if (!accountId) {
			accountId = 0;
		}

		if(Number.isNaN(lastSort)) {
			lastSort = 9999999999;
		}

		return orm(c).select().from(account).where(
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

	async delete(c, params, userId) {

		let { accountId } = params;

		const user = await userService.selectById(c, userId);
		const accountRow = await this.selectById(c, accountId);

		if (accountRow.email === user.email) {
			throw new BizError(t('delMyAccount'));
		}

		if (accountRow.userId !== user.userId) {
			throw new BizError(t('noUserAccount'));
		}

		const { syncDelete } = await settingService.query(c);
		if (syncDelete === settingConst.syncDelete.OPEN) {
			await this.physicsDelete(c, { accountId });
			return;
		}

		await orm(c).update(account).set({ isDel: isDel.DELETE }).where(
			and(eq(account.userId, userId),
				eq(account.accountId, accountId)))
			.run();
	},

	selectById(c, accountId) {
		return orm(c).select().from(account).where(
			and(eq(account.accountId, accountId),
				eq(account.isDel, isDel.NORMAL)))
			.get();
	},

	async insert(c, params) {
		await orm(c).insert(account).values({ ...params }).returning();
	},

	async insertList(c, list) {
		await orm(c).insert(account).values(list).run();
	},

	async physicsDeleteByUserIds(c, userIds) {
		await emailService.physicsDeleteUserIds(c, userIds);
		// 文件夹按账号分，删用户时连带清掉其账号的文件夹行，别留孤儿（上游 3669d91）
		const rows = await orm(c).select({ accountId: account.accountId }).from(account)
			.where(inArray(account.userId, userIds)).all();
		if (rows.length) {
			await orm(c).delete(folder).where(inArray(folder.accountId, rows.map(r => r.accountId))).run();
		}
		// account 行不在这里删：与 user 行在 userService.physicsDelete 最后同批删除，避免用户删失败时邮箱地址已被释放（上游 11d3dee）
	},

	async selectUserAccountCountList(c, userIds, del = isDel.NORMAL) {
		const result = await orm(c)
			.select({
				userId: account.userId,
				count: count(account.accountId)
			})
			.from(account)
			.where(and(
				inArray(account.userId, userIds),
				eq(account.isDel, del)
			))
			.groupBy(account.userId)
		return result;
	},

	async countUserAccount(c, userId) {
		const { num } = await orm(c).select({num: count()}).from(account).where(and(eq(account.userId, userId),eq(account.isDel, isDel.NORMAL))).get();
		return num;
	},

	async restoreByEmail(c, email) {
		await orm(c).update(account).set({isDel: isDel.NORMAL}).where(sql`${account.email} COLLATE NOCASE = ${email}`).run();
	},

	async restoreByUserId(c, userId) {
		await orm(c).update(account).set({isDel: isDel.NORMAL}).where(eq(account.userId, userId)).run();
	},

	async setForward(c, params, userId) {
		const { accountId, forwardEmail, forwardStatus, forwardRuleFrom, forwardRuleSubject, applyToAll } = params;
		const accountRow = await this.selectById(c, accountId);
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
		await orm(c).update(account).set(forwardValues)
			.where(and(eq(account.userId, userId), eq(account.accountId, accountId))).run();
		// 批量应用：只在开启转发时，把同一套转发设置同步到该用户名下其他未删除的邮箱
		let appliedCount = 1;
		if (applyToAll && status === settingConst.forwardStatus.OPEN) {
			const others = await orm(c).select({ accountId: account.accountId }).from(account)
				.where(and(eq(account.userId, userId), ne(account.accountId, accountId), eq(account.isDel, isDel.NORMAL))).all();
			if (others.length > 0) {
				await orm(c).update(account).set(forwardValues)
					.where(and(eq(account.userId, userId), ne(account.accountId, accountId), eq(account.isDel, isDel.NORMAL))).run();
				appliedCount += others.length;
			}
		}
		// 保存时就自动把目标地址加进 Cloudflare（CF 会自动发验证邮件），不用等到转发失败才加；
		// 加不上也不影响保存，失败时由转发失败提醒兜底重试
		if (status !== settingConst.forwardStatus.OPEN) {
			return { verifyStatus: 'off', appliedCount };
		}
		if (!c.env.cf_routing_token || !c.env.cf_account_id) {
			return { verifyStatus: 'no-token', appliedCount };
		}
		return { verifyStatus: await emailService.ensureDestinationVerified(c, target), appliedCount };
	},

	async setName(c, params, userId) {
		const { name, accountId } = params
		if (name.length > 30) {
			throw new BizError(t('usernameLengthLimit'));
		}
		await orm(c).update(account).set({name}).where(and(eq(account.userId, userId),eq(account.accountId, accountId))).run();
	},

	async allAccount(c, params) {

		let { userId, num, size } = params

		userId = Number(userId)

		num = Number(num)
		size = Number(size)

		if (size > 30) {
			size = 30;
		}

		num = (num - 1) * size;

		const userRow = await userService.selectByIdIncludeDel(c, userId);

		const list = await orm(c).select().from(account).where(and(eq(account.userId, userId),ne(account.email,userRow.email))).limit(size).offset(num);
		const { total } = await orm(c).select({ total: count() }).from(account).where(eq(account.userId, userId)).get();

		return { list, total }
	},

	async physicsDelete(c, params) {
		const { accountId } = params
		await emailService.physicsDeleteByAccountId(c, accountId)
		await orm(c).delete(folder).where(eq(folder.accountId, accountId)).run();
		await orm(c).delete(account).where(eq(account.accountId, accountId)).run();
	},

	async setAllReceive(c, params, userId) {
		let a = null
		const { accountId } = params;
		const accountRow = await this.selectById(c, accountId);
		if (accountRow.userId !== userId) {
			return;
		}
		await orm(c).update(account).set({ allReceive: accountConst.allReceive.CLOSE }).where(eq(account.userId, userId)).run();
		await orm(c).update(account).set({ allReceive: accountRow.allReceive ? 0 : 1 }).where(eq(account.accountId, accountId)).run();
	},

	async setAsTop(c, params, userId) {
		const { accountId } = params;
		const userRow = await userService.selectById(c, userId);
		const mainAccountRow = await accountService.selectByEmailIncludeDel(c, userRow.email);
		let mainSort = mainAccountRow.sort === 0 ? 2 : mainAccountRow.sort + 1;
		await orm(c).update(account).set({ sort: mainSort }).where(eq(account.accountId, mainAccountRow.accountId)).run();
		await orm(c).update(account).set({ sort: mainSort - 1 }).where(and(eq(account.accountId, accountId),eq(account.userId,userId))).run();
	}
};

export default accountService;
