import orm from '../entity/orm';
import { star } from '../entity/star';
import emailService from './email-service';
import BizError from '../error/biz-error';
import { and, desc, eq, lt, sql, inArray } from 'drizzle-orm';
import email from '../entity/email';
import { emailListColumns } from '../lib/email-list-columns';
import { attConst, isDel } from '../const/entity-const';
import { att } from '../entity/att';
import { t } from '../i18n/i18n'
const starService = {

	async add(c, params, userId) {
		const { emailId } = params;
		const email = await emailService.selectById(c, emailId);
		if (!email) {
			throw new BizError(t('starNotExistEmail'));
		}
		if (email.userId !== userId) {
			throw new BizError(t('starNotExistEmail'));
		}
		const exist = await orm(c).select().from(star).where(
			and(
				eq(star.userId, userId),
				eq(star.emailId, emailId)))
			.get()

		if (exist) {
			return
		}

		await orm(c).insert(star).values({ userId, emailId }).run();
	},

	async cancel(c, params, userId) {
		const { emailId } = params;
		await orm(c).delete(star).where(
			and(
				eq(star.userId, userId),
				eq(star.emailId, emailId)))
			.run();
	},

	async list(c, params, userId) {
		let { emailId, size } = params;
		emailId = Number(emailId) || 0;
		size = Number(size);

		const list = await orm(c).select({
			isStar: sql`1`.as('isStar'),
			starId: star.starId,
			...emailListColumns,
			// 列表回形针标识：只算真正附件（type=ATT），正文内嵌图不算
			hasAttachment: sql`EXISTS (SELECT 1 FROM ${att} WHERE ${att.emailId} = ${email.emailId} AND ${att.type} = ${attConst.type.ATT})`.as('hasAttachment'),
			// 列表图片标识：正文有内嵌图（type=EMBED）时显示（不再读 content 补历史漏记，见 email-service）
			hasInlineImage: sql`EXISTS (SELECT 1 FROM ${att} WHERE ${att.emailId} = ${email.emailId} AND ${att.type} = ${attConst.type.EMBED})`.as('hasInlineImage')
		}).from(star)
			.leftJoin(email, eq(email.emailId, star.emailId))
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

		await emailService.fillMissingSummaries(c, list);
		return { list };
	},
	async removeByEmailIds(c, emailIds) {
		// D1 单条语句最多 100 个绑定参数，inArray 每 id 占 1 个，超 100 个 id 必须分批
		for (let i = 0; i < emailIds.length; i += 95) {
			await orm(c).delete(star).where(inArray(star.emailId, emailIds.slice(i, i + 95))).run();
		}
	},

	async removeByUserIds(c, userIds) {
		await orm(c).delete(star).where(inArray(star.userId, userIds)).run();
	}
};

export default starService;
