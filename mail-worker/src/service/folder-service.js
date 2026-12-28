import orm from '../entity/orm';
import { folder } from '../entity/folder';
import { account } from '../entity/account';
import user from '../entity/user';
import { role } from '../entity/role';
import { t } from '../i18n/i18n';
import { email } from '../entity/email';
import accountService from './account-service';
import { and, asc, count, eq, inArray, ne, sql } from 'drizzle-orm';
import BizError from '../error/biz-error';
import { emailConst, isDel } from '../const/entity-const';

const MAX_NAME_LEN = 20;

function cleanName(name) {
	const cleaned = String(name ?? '').trim();
	if (!cleaned) {
		throw new BizError('文件夹名称不能为空', 400);
	}
	if ([...cleaned].length > MAX_NAME_LEN) {
		throw new BizError('文件夹名称不能超过 20 个字', 400);
	}
	return cleaned;
}

// 账号必须存在、没删、属于当前用户；否则 404（不透露别人的账号是否存在）
async function getOwnedAccount(c, accountId, userId) {
	const row = await accountService.selectById(c, accountId);
	if (!row || row.userId !== userId) {
		throw new BizError('邮箱不存在', 404);
	}
	return row;
}

// 文件夹必须存在，且所属账号属于当前用户
async function getOwnedFolder(c, folderId, userId) {
	const row = await orm(c).select().from(folder)
		.where(eq(folder.folderId, folderId)).get();
	if (!row) {
		throw new BizError('文件夹不存在', 404);
	}
	await getOwnedAccount(c, row.accountId, userId);
	return row;
}

const folderService = {

	// 文件夹列表（当前账号的）：按 sort、创建时间排，每项带未读数
	// （收到的、没删、非垃圾、未读、且确实在这个文件夹里的邮件）
	async list(c, params, userId) {
		const accountId = Number(params.accountId);
		if (!accountId) {
			throw new BizError('邮箱不存在', 404);
		}
		await getOwnedAccount(c, accountId, userId);
		const rows = await orm(c).select().from(folder)
			.where(eq(folder.accountId, accountId))
			.orderBy(asc(folder.sort), asc(folder.folderId)).all();
		const unreadRows = await orm(c)
			.select({ folderId: email.folderId, count: count() }).from(email)
			.where(and(
				eq(email.userId, userId),
				eq(email.accountId, accountId),
				eq(email.type, emailConst.type.RECEIVE),
				eq(email.isDel, isDel.NORMAL),
				eq(email.isSpam, 0),
				eq(email.unread, emailConst.unread.UNREAD),
			))
			.groupBy(email.folderId).all();
		const unreadMap = new Map(unreadRows.map(r => [r.folderId, r.count]));
		return rows.map(row => ({ ...row, unread: unreadMap.get(row.folderId) || 0 }));
	},

	// 新建文件夹：同一账号下重名要拦
	async add(c, body, userId) {
		const accountId = Number(body.accountId);
		const name = cleanName(body.name);
		await getOwnedAccount(c, accountId, userId);
		// 重名判定不分大小写（上游 3669d91 的唯一索引口径），DB 层另有唯一索引兜底并发
		// 数量上限（上游 ba88d25）：角色 folderCount 为 0 表示不限，管理员不限；
		// fork 文件夹按账号分，上限按该用户全部账号的文件夹总数算
		const owner = await orm(c).select({ email: user.email, folderCount: role.folderCount })
			.from(user).leftJoin(role, eq(role.roleId, user.type))
			.where(eq(user.userId, userId)).get();
		if (owner && owner.email !== c.env.admin && owner.folderCount > 0) {
			const { total } = await orm(c).select({ total: count() }).from(folder)
				.innerJoin(account, eq(account.accountId, folder.accountId))
				.where(eq(account.userId, userId)).get();
			if (total >= owner.folderCount) {
				throw new BizError(t('folderLimit'), 403);
			}
		}
		const dup = await orm(c).select({ folderId: folder.folderId }).from(folder)
			.where(and(eq(folder.accountId, accountId), sql`${folder.name} COLLATE NOCASE = ${name}`)).get();
		if (dup) {
			throw new BizError('同名文件夹已存在', 400);
		}
		// sort 取现有最大值 +1（上游口径）：用总数的话删过文件夹后会与现存 sort 重复
		const { maxSort } = await orm(c).select({ maxSort: sql`COALESCE(MAX(${folder.sort}), -1)` }).from(folder)
			.where(eq(folder.accountId, accountId)).get();
		const inserted = await orm(c).insert(folder).values({
			accountId,
			name,
			sort: maxSort + 1,
		}).returning().get();
		return inserted;
	},

	// 改名：同一账号下重名要拦（自己除外）
	async rename(c, body, userId) {
		const folderId = Number(body.folderId);
		const name = cleanName(body.name);
		const row = await getOwnedFolder(c, folderId, userId);
		const dup = await orm(c).select({ folderId: folder.folderId }).from(folder)
			.where(and(
				eq(folder.accountId, row.accountId),
				sql`${folder.name} COLLATE NOCASE = ${name}`,
				ne(folder.folderId, folderId)
			)).get();
		if (dup) {
			throw new BizError('同名文件夹已存在', 400);
		}
		await orm(c).update(folder).set({ name })
			.where(eq(folder.folderId, folderId)).run();
	},

	// 上移/下移文件夹（上游 3669d91）：与同账号相邻文件夹交换位置后把 sort 重写成
	// 连续序号，顺带修复历史 sort 重复（旧版新建用总数当 sort，删过文件夹就会重复）
	async sort(c, body, userId) {
		const folderId = Number(body.folderId);
		const direction = body.direction;
		if (!['up', 'down'].includes(direction)) {
			throw new BizError('方向不正确', 400);
		}
		const row = await getOwnedFolder(c, folderId, userId);
		const rows = await orm(c).select({ folderId: folder.folderId }).from(folder)
			.where(eq(folder.accountId, row.accountId))
			.orderBy(asc(folder.sort), asc(folder.folderId)).all();
		const index = rows.findIndex(r => r.folderId === folderId);
		const target = direction === 'up' ? index - 1 : index + 1;
		if (index < 0 || target < 0 || target >= rows.length) {
			return;
		}
		[rows[index], rows[target]] = [rows[target], rows[index]];
		await orm(c).batch(rows.map((r, i) =>
			orm(c).update(folder).set({ sort: i }).where(eq(folder.folderId, r.folderId))
		));
	},

	// 删除文件夹：先把里面的邮件 folder_id 置 0（回收件箱），再删文件夹行；
	// 返回被移回的邮件 id，前端靠它发归属信号（pushDeleteIds），让收件箱等列表
	// 下次切回来时重拉，否则 keep-alive 的收件箱还显示删文件夹前的旧数据
	async delete(c, params, userId) {
		const folderId = Number(params.folderId);
		const row = await getOwnedFolder(c, folderId, userId);
		const moved = await orm(c).select({ emailId: email.emailId }).from(email).where(and(
			eq(email.userId, userId),
			eq(email.accountId, row.accountId),
			eq(email.folderId, folderId)
		)).all();
		await orm(c).update(email).set({ folderId: 0 }).where(and(
			eq(email.userId, userId),
			eq(email.accountId, row.accountId),
			eq(email.folderId, folderId)
		)).run();
		await orm(c).delete(folder).where(eq(folder.folderId, folderId)).run();
		return { emailIds: moved.map(m => m.emailId) };
	},

	// 批量移动邮件：只动收到的、没删、非垃圾的邮件（草稿、已发送、垃圾、回收站不参与）；
	// folderId=0 表示移回收件箱；目标文件夹必须属于同一个账号
	async move(c, body, userId) {
		const accountId = Number(body.accountId);
		const folderId = Number(body.folderId);
		const emailIds = (Array.isArray(body.emailIds) ? body.emailIds : String(body.emailIds || '').split(','))
			.map(Number).filter(Number.isFinite);
		if (!emailIds.length) {
			throw new BizError('请选择要移动的邮件', 400);
		}
		if (!accountId) {
			throw new BizError('邮箱不存在', 404);
		}
		await getOwnedAccount(c, accountId, userId);
		if (folderId !== 0) {
			const target = await orm(c).select().from(folder)
				.where(eq(folder.folderId, folderId)).get();
			if (!target || target.accountId !== accountId) {
				throw new BizError('文件夹不存在', 404);
			}
		}
		const owned = await orm(c).select({ emailId: email.emailId }).from(email).where(and(
			eq(email.userId, userId),
			eq(email.accountId, accountId),
			eq(email.type, emailConst.type.RECEIVE),
			eq(email.isDel, isDel.NORMAL),
			eq(email.isSpam, 0),
			inArray(email.emailId, emailIds)
		)).all();
		const ownedIds = owned.map(r => r.emailId);
		// D1 单语句最多 100 个绑定参数，批量移动按 95 分批（上游 move 上限 95 的口径）
		for (let i = 0; i < ownedIds.length; i += 95) {
			await orm(c).update(email).set({ folderId })
				.where(inArray(email.emailId, ownedIds.slice(i, i + 95))).run();
		}
		return { moved: ownedIds.length, emailIds: ownedIds };
	},
};

export default folderService;
