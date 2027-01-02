import { zValidator } from '../hono/validator';
import { z } from 'zod';
import { cursor, id } from '../entity/dto/common';
import { emailIdDto, allEmailListDto, emailIdsDto, emailBatchDeleteDto, allEmailLatestDto } from '../entity/dto/email';
import app from '../hono/hono';
import emailService from '../service/email-service';
import adminNotifyService from '../service/admin-notify-service';
import auditService from '../service/audit-service';
import result from '../model/result';
import { notifyMailOpFromContext } from '../websocket/notify';

// 管理端邮件接口（上游列表/详情 + fork 下钻、成对删除、删除通知与审计）。

// 操作记录里的对象摘要：取前 3 个主题，多的折成“等 N 封”
function subjectDesc(rows: { subject?: string | null; sendEmail?: string | null }[]): string {
	const names = rows.slice(0, 3).map(r => `《${r.subject || r.sendEmail || ''}》`);
	return names.join('、') + (rows.length > 3 ? `等 ${rows.length} 封` : '');
}

// 获取邮件详情。
app.get('/allEmail/message', zValidator('query', emailIdDto), async (c) => {
	const data = await emailService.message(c.req.valid('query').emailId, { admin: true });
	// fork：正文不跨会话缓存，不下发 Cache-Control（用户定版规矩）
	return c.json(result.ok(data));
});

// 邮件详情（fork 版 detail，前端全部邮件页在用）。
app.get('/allEmail/detail', zValidator('query', emailIdDto), async (c) => {
	const data = await emailService.detail(c.req.valid('query').emailId, { admin: true });
	return c.json(result.ok(data));
});

// 同一批发送的成对邮件（发件份/收件份）。
app.get('/allEmail/pairs', zValidator('query', emailIdDto), async (c) => {
	const data = await emailService.pairs(c.req.valid('query').emailId, { admin: true });
	return c.json(result.ok(data));
});

// 管理区下钻：用户列表（全部邮件/全部附件共用）。
app.get('/allEmail/users', async (c) => {
	const data = await emailService.adminUsers();
	return c.json(result.ok(data));
});

// 管理区下钻：某用户的邮箱列表。
app.get('/allEmail/accounts', zValidator('query', z.object({ userId: id })), async (c) => {
	const data = await emailService.adminAccounts(c.req.valid('query').userId);
	return c.json(result.ok(data));
});

// 查询列表（fork 下钻过滤 accountId/userId 放宽保留，别被 Zod 剥掉）。
const allEmailListForkDto = allEmailListDto.extend({
	accountId: cursor.optional(),
	userId: cursor.optional()
});

app.get('/allEmail/list', zValidator('query', allEmailListForkDto), async (c) => {
	const data = await emailService.allList(c.req.valid('query'));
	return c.json(result.ok(data));
});

// 删除记录：pair=1 成对删除；notify=1 通知发件人；reason 记入审计。
const allEmailDeleteDto = emailIdsDto.extend({
	notify: z.string().optional(),
	pair: z.string().optional(),
	reason: z.string().optional()
});

app.delete('/allEmail/delete', zValidator('query', allEmailDeleteDto), async (c) => {
	const query = c.req.valid('query');
	const notify = query.notify === '1';
	const reason = (query.reason || '').slice(0, 200);
	let emailIds = query.emailIds;
	// pair=1：成对删除，把同一批发送的发件份与收件份一起删掉
	if (query.pair === '1' && emailIds.length > 0) {
		emailIds = await emailService.expandToSendGroup(emailIds);
	}
	const rows = await emailService.selectByIds(emailIds);
	await emailService.physicsDelete({ emailIds });
	notifyMailOpFromContext(c, { op: 'delete', emailIds, userIds: [...new Set(rows.map(r => r.userId))] });
	if (notify && rows.length > 0 && await adminNotifyService.isEnabled()) {
		await adminNotifyService.notifyEmailDeleted(rows, reason);
	}
	if (rows.length > 0) {
		await auditService.logFor({ action: 'delete_email', targetType: 'email', targetDesc: subjectDesc(rows), detail: reason });
	}
	return c.json(result.ok(emailIds));
});

// 按条件批量删除（同样支持删除通知与审计）。
const allEmailBatchDeleteDto = emailBatchDeleteDto.extend({
	notify: z.string().optional(),
	reason: z.string().optional()
});

app.delete('/allEmail/batchDelete', zValidator('query', allEmailBatchDeleteDto), async (c) => {
	const query = c.req.valid('query');
	const notify = query.notify === '1';
	const reason = (query.reason || '').slice(0, 200);
	const rows = await emailService.batchDelete(query) ?? [];
	notifyMailOpFromContext(c, { op: 'delete', emailIds: rows.map(r => r.emailId), userIds: [...new Set(rows.map(r => r.userId))] });
	if (notify && rows.length > 0 && await adminNotifyService.isEnabled()) {
		await adminNotifyService.notifyEmailDeleted(rows, reason);
	}
	if (rows.length > 0) {
		await auditService.logFor({ action: 'delete_email', targetType: 'email', targetDesc: subjectDesc(rows), detail: reason });
	}
	return c.json(result.ok());
});

// 拉取最新邮件。
app.get('/allEmail/latest', zValidator('query', allEmailLatestDto), async (c) => {
	const list = await emailService.allEmailLatest(c.req.valid('query'));
	return c.json(result.ok(list));
});
