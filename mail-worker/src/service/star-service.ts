import { db } from '../hono/context';
import type { StarListDto, EmailIdDto } from '../entity/dto/email';
import type { EmailListVo } from '../entity/vo/email';
import { star } from '../entity/star';
import emailService from './email-service';
import BizError from '../error/biz-error';
import { and, desc, eq, lt, sql, inArray } from 'drizzle-orm';
import email from '../entity/email';
import { emailListRow } from '../entity/row/email';
import { attConst, emailConst, isDel } from '../const/entity-const';
import { att } from '../entity/att';
import { t } from '../i18n/i18n'

// 星标邮件。

const starService = {

	// 为邮件加星。
	async add(params: EmailIdDto, userId: number): Promise<void> {
		const { emailId } = params;
		// 回收站允许编辑星标，恢复邮件后沿用该星标。
		const owned = await db().select({ emailId: email.emailId }).from(email)
			.where(and(
				eq(email.emailId, emailId),
				eq(email.userId, userId),
				inArray(email.isDel, [isDel.NORMAL, emailConst.TRASH])
			)).get();
		if (!owned) {
			throw new BizError(t('starNotExistEmail'));
		}
		const exist = await db().select().from(star).where(
			and(
				eq(star.userId, userId),
				eq(star.emailId, emailId)))
			.get()

		if (exist) {
			return
		}

		await db().insert(star).values({ userId, emailId }).run();
	},

	// 移除星标。
	async cancel(params: EmailIdDto, userId: number): Promise<void> {
		const { emailId } = params;
		await db().delete(star).where(
			and(
				eq(star.userId, userId),
				eq(star.emailId, emailId)))
			.run();
	},

	// 列出星标邮件。
	async list(params: StarListDto, userId: number): Promise<EmailListVo> {
		const { emailId, size } = params;

		const list = await db().select({
			isStar: sql<number>`${emailConst.isStar.YES}`.as('isStar'),
			starId: star.starId,
			...emailListRow,
			// fork 列表判断归属、回收站与垃圾状态要用的列（上游 emailListRow 没有）
			accountId: email.accountId,
			isSpam: email.isSpam,
			trashTime: email.trashTime,
			// 列表回形针标识：只算真正附件（type=ATT），正文内嵌图不算
			hasAttachment: sql<number>`EXISTS (SELECT 1 FROM ${att} WHERE ${att.emailId} = ${email.emailId} AND ${att.type} = ${attConst.type.ATT})`.as('hasAttachment'),
			// 列表图片标识：正文有内嵌图（type=EMBED）时显示
			hasInlineImage: sql<number>`EXISTS (SELECT 1 FROM ${att} WHERE ${att.emailId} = ${email.emailId} AND ${att.type} = ${attConst.type.EMBED})`.as('hasInlineImage')
		}).from(star)
			.innerJoin(email, eq(email.emailId, star.emailId))
			.where(
				and(
					eq(star.userId, userId),
					eq(email.isDel, isDel.NORMAL),
					eq(email.isSpam, 0),
					...emailService.mailSearchFilters(params, userId),
					emailId ? lt(star.emailId, emailId) : undefined))
			.orderBy(desc(star.emailId))
			.limit(size)
			.all();

		await emailService.fillMissingSummaries(list);
		return { list };
	},
	// 清理指定邮件的星标。
	async removeByEmailIds(emailIds: number[]): Promise<void> {
		// D1 单条语句最多 100 个绑定参数，inArray 每 id 占 1 个，超 100 个 id 必须分批
		for (let i = 0; i < emailIds.length; i += 95) {
			await db().delete(star).where(inArray(star.emailId, emailIds.slice(i, i + 95))).run();
		}
	},

	// 按用户清理星标。
	async removeByUserIds(userIds: number[]): Promise<void> {
		await db().delete(star).where(inArray(star.userId, userIds)).run();
	}
};

export default starService;
