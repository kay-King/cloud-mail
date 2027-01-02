import { db, env } from '../hono/context';
import folder from '../entity/folder';
import user from '../entity/user';
import { role } from '../entity/role';
import { t } from '../i18n/i18n';
import { email } from '../entity/email';
import accountService from './account-service';
import { and, asc, count, eq, inArray, ne, sql } from 'drizzle-orm';
import BizError from '../error/biz-error';
import { emailConst, isDel } from '../const/entity-const';

// 自定义文件夹（fork：按邮箱账号分，带未读数）。上游 TS 版改成按用户分（folder.user_id），
// 与 fork 的表结构（folder.account_id）和前端按账号切换的用法不等价，故保留 fork 语义，
// 只适配上游的 db()/env() 全局上下文与类型标注；API 层需按此签名接（见汇报）。

export interface FolderListParams { accountId?: number | string }
export interface FolderAddParams { accountId?: number | string; name?: string }
export interface FolderRenameParams { folderId?: number | string; name?: string }
export interface FolderSortParams { folderId?: number | string; direction?: string }
export interface FolderDeleteParams { folderId?: number | string }
export interface FolderMoveParams { accountId?: number | string; folderId?: number | string; emailIds?: number[] | string }

const MAX_NAME_LEN = 20;

function cleanName(name: unknown): string {
	const cleaned = String(name ?? '').trim();
	if (!cleaned) {
		throw new BizError(t('folderNameRequired'), 400);
	}
	if ([...cleaned].length > MAX_NAME_LEN) {
		throw new BizError('文件夹名称不能超过 20 个字', 400);
	}
	return cleaned;
}

// 账号必须存在、没删、属于当前用户；否则 404（不透露别人的账号是否存在）
async function getOwnedAccount(accountId: number, userId: number) {
	const row = await accountService.selectById(accountId);
	if (!row || row.userId !== userId) {
		throw new BizError('邮箱不存在', 404);
	}
	return row;
}

// 文件夹必须存在，且所属账号属于当前用户
async function getOwnedFolder(folderId: number, userId: number) {
	const row = await db().select().from(folder)
		.where(eq(folder.folderId, folderId)).get();
	if (!row) {
		throw new BizError(t('folderMissing'), 404);
	}
	await getOwnedAccount(row.accountId, userId);
	return row;
}

const folderService = {

	// 文件夹列表（当前账号的）：按 sort、创建时间排，每项带未读数
	// （收到的、没删、非垃圾、未读、且确实在这个文件夹里的邮件）
	async list(params: FolderListParams, userId: number) {
		const accountId = Number(params.accountId);
		if (!accountId) {
			throw new BizError('邮箱不存在', 404);
		}
		await getOwnedAccount(accountId, userId);
		const rows = await db().select().from(folder)
			.where(eq(folder.accountId, accountId))
			.orderBy(asc(folder.sort), asc(folder.folderId)).all();
		const unreadRows = await db()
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
	async add(body: FolderAddParams, userId: number) {
		const accountId = Number(body.accountId);
		const name = cleanName(body.name);
		await getOwnedAccount(accountId, userId);
		// 重名判定不分大小写（上游 3669d91 的唯一索引口径），DB 层另有唯一索引兜底并发，
		// 并发撞唯一索引时在下面转成同样的友好错误
		const dup = await db().select({ folderId: folder.folderId }).from(folder)
			.where(and(eq(folder.accountId, accountId), sql`${folder.name} COLLATE NOCASE = ${name}`)).get();
		if (dup) {
			throw new BizError(t('folderDuplicate'), 400);
		}
		// 数量上限（上游 ba88d25）：角色 folderCount 为 0 表示不限，管理员不限；
		// fork 文件夹按账号分，上限按该用户全部账号的文件夹总数算（join account 计数）
		const owner = await db().select({ email: user.email, folderCount: role.folderCount })
			.from(user).leftJoin(role, eq(role.roleId, user.type))
			.where(eq(user.userId, userId)).get();
		const limited = owner && owner.email !== env().admin && (owner.folderCount ?? 0) > 0;
		try {
			if (!limited) {
				// sort 取现有最大值 +1（上游口径）：用总数的话删过文件夹后会与现存 sort 重复
				const maxSort = (await db().select({ maxSort: sql<number>`COALESCE(MAX(${folder.sort}), -1)` }).from(folder)
					.where(eq(folder.accountId, accountId)).get())?.maxSort ?? -1;
				return await db().insert(folder).values({
					accountId,
					name,
					sort: maxSort + 1,
				}).returning().get();
			}
			// 上限原子执法（上游手法）：计数与插入同一条 INSERT...SELECT...HAVING，
			// 并发新建也超不过 folderCount，先查后插的竞态窗口不存在。sort 同样在
			// 这条语句里取本账号现有最大值 +1（CASE 只挑本账号的行；用户一个文件夹
			// 都没有时聚合仍返回一行，MAX 为 NULL 走 -1+1=0）。HAVING 不满足时不插
			// 入、RETURNING 无行，据此报上限错误
			const row = await env().db.prepare(`
				INSERT INTO folder (account_id, name, sort)
				SELECT ?, ?, COALESCE(MAX(CASE WHEN folder.account_id = ? THEN folder.sort END), -1) + 1
				FROM folder
				JOIN account ON account.account_id = folder.account_id
				WHERE account.user_id = ?
				HAVING COUNT(*) < ?
				RETURNING folder_id, account_id, name, sort, create_time
			`).bind(accountId, name, accountId, userId, owner.folderCount).first<{ folder_id: number; account_id: number; name: string; sort: number; create_time: string }>();
			if (!row) {
				throw new BizError(t('folderLimit'), 403);
			}
			return {
				folderId: row.folder_id,
				accountId: row.account_id,
				name: row.name,
				sort: row.sort,
				createTime: row.create_time,
			};
		} catch (e) {
			if (e instanceof BizError) throw e;
			if (/UNIQUE constraint failed/i.test(e instanceof Error ? e.message : '')) {
				throw new BizError(t('folderDuplicate'), 400);
			}
			throw e;
		}
	},

	// 改名：同一账号下重名要拦（自己除外）
	async rename(body: FolderRenameParams, userId: number) {
		const folderId = Number(body.folderId);
		const name = cleanName(body.name);
		const row = await getOwnedFolder(folderId, userId);
		const dup = await db().select({ folderId: folder.folderId }).from(folder)
			.where(and(
				eq(folder.accountId, row.accountId),
				sql`${folder.name} COLLATE NOCASE = ${name}`,
				ne(folder.folderId, folderId)
			)).get();
		if (dup) {
			throw new BizError(t('folderDuplicate'), 400);
		}
		await db().update(folder).set({ name })
			.where(eq(folder.folderId, folderId)).run();
	},

	// 上移/下移文件夹（上游 3669d91）：与同账号相邻文件夹交换位置后把 sort 重写成
	// 连续序号，顺带修复历史 sort 重复（旧版新建用总数当 sort，删过文件夹就会重复）
	async sort(body: FolderSortParams, userId: number) {
		const folderId = Number(body.folderId);
		const direction = body.direction;
		if (direction !== 'up' && direction !== 'down') {
			throw new BizError('方向不正确', 400);
		}
		const row = await getOwnedFolder(folderId, userId);
		const rows = await db().select({ folderId: folder.folderId }).from(folder)
			.where(eq(folder.accountId, row.accountId))
			.orderBy(asc(folder.sort), asc(folder.folderId)).all();
		const index = rows.findIndex(r => r.folderId === folderId);
		const target = direction === 'up' ? index - 1 : index + 1;
		if (index < 0 || target < 0 || target >= rows.length) {
			return;
		}
		[rows[index], rows[target]] = [rows[target], rows[index]];
		await db().batch(rows.map((r, i) =>
			db().update(folder).set({ sort: i }).where(eq(folder.folderId, r.folderId))
		) as unknown as Parameters<ReturnType<typeof db>['batch']>[0]);
	},

	// 删除文件夹：先把里面的邮件 folder_id 置 0（回收件箱），再删文件夹行；
	// 返回被移回的邮件 id，前端靠它发归属信号（pushDeleteIds），让收件箱等列表
	// 下次切回来时重拉，否则 keep-alive 的收件箱还显示删文件夹前的旧数据
	async delete(params: FolderDeleteParams, userId: number) {
		const folderId = Number(params.folderId);
		const row = await getOwnedFolder(folderId, userId);
		const moved = await db().select({ emailId: email.emailId }).from(email).where(and(
			eq(email.userId, userId),
			eq(email.accountId, row.accountId),
			eq(email.folderId, folderId)
		)).all();
		await db().update(email).set({ folderId: 0 }).where(and(
			eq(email.userId, userId),
			eq(email.accountId, row.accountId),
			eq(email.folderId, folderId)
		)).run();
		await db().delete(folder).where(eq(folder.folderId, folderId)).run();
		return { emailIds: moved.map(m => m.emailId) };
	},

	// 批量移动邮件：只动收到的、没删、非垃圾的邮件（草稿、已发送、垃圾、回收站不参与）；
	// folderId=0 表示移回收件箱；目标文件夹必须属于同一个账号
	async move(body: FolderMoveParams, userId: number) {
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
		await getOwnedAccount(accountId, userId);
		if (folderId !== 0) {
			const target = await db().select().from(folder)
				.where(eq(folder.folderId, folderId)).get();
			if (!target || target.accountId !== accountId) {
				throw new BizError(t('folderMissing'), 404);
			}
		}
		const owned = await db().select({ emailId: email.emailId }).from(email).where(and(
			eq(email.userId, userId),
			eq(email.accountId, accountId),
			eq(email.type, emailConst.type.RECEIVE),
			eq(email.isDel, isDel.NORMAL),
			eq(email.isSpam, 0),
			inArray(email.emailId, emailIds)
		)).all();
		const ownedIds = owned.map(r => r.emailId);
		// 目标文件夹存在校验并进 UPDATE 的 EXISTS 子查询（上游手法）：上面的预检
		// 之后文件夹被并发删掉时，这条更新整批不落，不留悬空 folder_id；移回收件箱
		// （folderId=0）没有目标文件夹，不加守卫。分批/过滤语义不变
		const targetGuard = folderId === 0 ? undefined
			: sql`EXISTS (SELECT 1 FROM ${folder} WHERE ${folder.folderId} = ${folderId} AND ${folder.accountId} = ${accountId})`;
		const movedIds: number[] = [];
		// D1 单语句最多 100 个绑定参数，批量移动按 95 分批（上游 move 上限 95 的口径）；
		// EXISTS 守卫另占 2 个参数，95+2 仍在上限内
		for (let i = 0; i < ownedIds.length; i += 95) {
			const rows = await db().update(email).set({ folderId })
				.where(and(inArray(email.emailId, ownedIds.slice(i, i + 95)), targetGuard))
				.returning({ emailId: email.emailId }).all();
			movedIds.push(...rows.map(r => r.emailId));
		}
		return { moved: movedIds.length, emailIds: movedIds };
	},
};

export default folderService;
