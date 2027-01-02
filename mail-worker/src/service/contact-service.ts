import { db } from '../hono/context';
import { contact, type Contact } from '../entity/contact';
import BizError from '../error/biz-error';
import { and, asc, count, eq, inArray, like, ne, or, sql, type SQL } from 'drizzle-orm';
import verifyUtils from '../utils/verify-utils';
import { t } from '../i18n/i18n';

const contactService = {

	// 通讯录列表：只查自己的；keyword 匹配姓名/邮箱/备注；按姓名排序
	async list(params: { keyword?: string; page?: string | number; size?: string | number }, userId: number): Promise<{ list: Contact[]; total: number }> {
		let page = Math.max(Number(params.page) || 1, 1);
		let size = Math.min(Math.max(Number(params.size) || 50, 1), 200);
		const keyword = String(params.keyword ?? '').trim();

		const conditions: SQL[] = [eq(contact.userId, userId)];
		if (keyword) {
			const pattern = `%${keyword}%`;
			conditions.push(or(
				like(contact.name, pattern),
				like(contact.email, pattern),
				like(contact.remark, pattern)
			)!);
		}
		const where = and(...conditions);

		const totalRow = await db().select({ total: count() }).from(contact).where(where).get();
		const list = await db().select().from(contact)
			.where(where)
			.orderBy(asc(contact.name), asc(contact.contactId))
			.limit(size)
			.offset((page - 1) * size)
			.all();

		return { list, total: totalRow?.total || 0 };
	},

	// 写信时收件人联想：按关键词匹配姓名/邮箱，取前 10 条
	async suggest(params: { keyword?: string }, userId: number): Promise<Contact[]> {
		const keyword = String(params.keyword || '').trim();
		if (!keyword) {
			return [];
		}
		const pattern = `%${keyword}%`;
		return db().select().from(contact)
			.where(and(
				eq(contact.userId, userId),
				or(
					like(contact.name, pattern),
					like(contact.email, pattern)
				)
			))
			.orderBy(asc(contact.name))
			.limit(10)
			.all();
	},

	async add(params: { name?: string; email?: string; remark?: string }, userId: number): Promise<Contact> {
		const { name = '', email, remark = '' } = params;
		const cleanEmail = typeof email === 'string' ? email.trim() : '';
		if (!cleanEmail || !verifyUtils.isEmail(cleanEmail)) {
			throw new BizError(t('notEmail'));
		}
		// 同一用户下邮箱不重复（大小写不敏感）：已有的直接返回，不建两条
		const exist = await db().select().from(contact).where(
			and(
				eq(contact.userId, userId),
				sql`lower(${contact.email}) = ${cleanEmail.toLowerCase()}`))
			.get();
		if (exist) {
			return exist;
		}
		const row = await db().insert(contact).values({
			userId,
			name: String(name).trim(),
			email: cleanEmail,
			remark: String(remark).trim()
		}).returning().get();
		return row;
	},

	async update(params: { contactId?: string | number; name?: string; email?: string; remark?: string }, userId: number): Promise<void> {
		const { contactId, name = '', email, remark = '' } = params;
		const cleanEmail = typeof email === 'string' ? email.trim() : '';
		if (!cleanEmail || !verifyUtils.isEmail(cleanEmail)) {
			throw new BizError(t('notEmail'));
		}
		const row = await db().select().from(contact).where(
			and(
				eq(contact.contactId, Number(contactId)),
				eq(contact.userId, userId)))
			.get();
		if (!row) {
			throw new BizError(t('notExistContact'));
		}
		// 改邮箱时不能撞上自己的另一条联系人（大小写不敏感，排除自身）
		const dup = await db().select({ contactId: contact.contactId }).from(contact).where(
			and(
				eq(contact.userId, userId),
				sql`lower(${contact.email}) = ${cleanEmail.toLowerCase()}`,
				ne(contact.contactId, Number(contactId))))
			.get();
		if (dup) {
			throw new BizError(t('contactEmailExists'));
		}
		await db().update(contact).set({
			name: String(name).trim(),
			email: cleanEmail,
			remark: String(remark).trim()
		}).where(eq(contact.contactId, Number(contactId))).run();
	},

	async delete(params: { contactIds?: string }, userId: number): Promise<void> {
		const contactIds = (params.contactIds || '').split(',').map(Number).filter(n => !isNaN(n));
		if (contactIds.length === 0) {
			return;
		}
		await db().delete(contact).where(
			and(
				eq(contact.userId, userId),
				inArray(contact.contactId, contactIds)))
			.run();
	},
};

export default contactService;
