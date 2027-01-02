import { env, userId } from '../hono/context';
import { zValidator } from '../hono/validator';
import { z } from 'zod';
import { cursor } from '../entity/dto/common';
import { emailIdDto, emailListDto, emailLatestDto, emailIdsDto, emailSendDto, emailReadDto, emailRestoreDto } from '../entity/dto/email';
import app from '../hono/hono';
import emailService from '../service/email-service';
import result from '../model/result';
import attService from '../service/att-service';
import mailExportService, { MAX_EXPORT } from '../service/mail-export-service';
import mailImportService, { MAX_IMPORT_BYTES } from '../service/mail-import-service';
import accountService from '../service/account-service';
import userService from '../service/user-service';
import BizError from '../error/biz-error';
import { notifyMailOpFromContext } from '../websocket/notify';

// 邮件接口（上游列表/发送 + fork 详情/成对、垃圾、导出导入与操作广播）。

async function checkAdmin(uid: number): Promise<boolean> {
	const userRow = await userService.selectById(uid);
	return !!userRow && userRow.email === env().admin;
}

function downloadResponse(data: Uint8Array, filename: string, contentType: string): Response {
	const encoded = encodeURIComponent(filename).replace(/['()]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
	return new Response(data, {
		headers: {
			'Content-Type': contentType,
			'Content-Disposition': `attachment; filename*=UTF-8''${encoded}`,
			'Content-Length': String(data.length ?? 0)
		}
	});
}

// 获取邮件详情。
app.get('/email/message', zValidator('query', emailIdDto), async (c) => {
	const data = await emailService.message(c.req.valid('query').emailId, { userId: userId() });
	// fork：正文不跨会话缓存，不下发 Cache-Control（用户定版规矩）
	return c.json(result.ok(data));
});

// 邮件详情（fork 版 detail，前端在用）。
app.get('/email/detail', zValidator('query', emailIdDto), async (c) => {
	const data = await emailService.detail(c.req.valid('query').emailId, { userId: userId() });
	return c.json(result.ok(data));
});

// 同一批发送的成对邮件。
app.get('/email/pairs', zValidator('query', emailIdDto), async (c) => {
	const data = await emailService.pairs(c.req.valid('query').emailId, { userId: userId() });
	return c.json(result.ok(data));
});

// 查询列表。
app.get('/email/list', zValidator('query', emailListDto), async (c) => {
	const data = await emailService.list(c.req.valid('query'), userId());
	return c.json(result.ok(data));
});

// 拉取最新邮件。
app.get('/email/latest', zValidator('query', emailLatestDto), async (c) => {
	const list = await emailService.latest(c.req.valid('query'), userId());
	return c.json(result.ok(list));
});

// 邮件信息（含星标状态）。
app.get('/email/info', zValidator('query', emailIdDto), async (c) => {
	const email = await emailService.info(c.req.valid('query'), userId());
	return c.json(result.ok(email));
});

// 删除记录（移入回收站），成功后广播。
app.delete('/email/delete', zValidator('query', emailIdsDto), async (c) => {
	const uid = userId();
	const query = c.req.valid('query');
	await emailService.delete(query, uid);
	notifyMailOpFromContext(c, { op: 'delete', emailIds: query.emailIds, userIds: [uid] });
	return c.json(result.ok());
});

// 恢复记录。
app.put('/email/restore', zValidator('json', emailRestoreDto), async (c) => {
	const uid = userId();
	const body = c.req.valid('json');
	await emailService.restore(body, uid);
	notifyMailOpFromContext(c, { op: 'restore', emailIds: body.emailIds, userIds: [uid] });
	return c.json(result.ok());
});

// 标为垃圾邮件。
app.put('/email/spam', zValidator('json', emailIdsDto), async (c) => {
	const uid = userId();
	const body = c.req.valid('json');
	await emailService.markSpam(body, uid);
	notifyMailOpFromContext(c, { op: 'spam', emailIds: body.emailIds, userIds: [uid] });
	return c.json(result.ok());
});

// 移出垃圾邮件。
app.put('/email/unspam', zValidator('json', emailIdsDto), async (c) => {
	const uid = userId();
	const body = c.req.valid('json');
	await emailService.unmarkSpam(body, uid);
	notifyMailOpFromContext(c, { op: 'unspam', emailIds: body.emailIds, userIds: [uid] });
	return c.json(result.ok());
});

// 清空垃圾邮件（accountId/allReceive 都可缺省，由 service 兜底）。
const clearSpamDto = z.object({
	accountId: cursor.optional(),
	allReceive: cursor.optional()
});

app.delete('/email/clear-spam', zValidator('query', clearSpamDto), async (c) => {
	const uid = userId();
	await emailService.clearSpam(c.req.valid('query'), uid);
	notifyMailOpFromContext(c, { op: 'clear-spam', emailIds: [], userIds: [uid] });
	return c.json(result.ok());
});

// 回收站彻底删除：fork 的 /email/physics-delete 与上游的 /email/trashDelete 同一处理。
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 两条路由共用，校验已由 zValidator 完成
const trashDelete = async (c: any) => {
	const uid = userId();
	const query = c.req.valid('query') as { emailIds: number[] };
	await emailService.physicsDeleteByUser(query, uid);
	notifyMailOpFromContext(c, { op: 'delete', emailIds: query.emailIds, userIds: [uid] });
	return c.json(result.ok());
};

app.delete('/email/physics-delete', zValidator('query', emailIdsDto), trashDelete);
app.delete('/email/trashDelete', zValidator('query', emailIdsDto), trashDelete);

// 查询附件。
app.get('/email/attList', zValidator('query', emailIdDto), async (c) => {
	const attList = await attService.list(c.req.valid('query'), userId());
	return c.json(result.ok(attList));
});

// 发送邮件，成功后广播已发送邮件 id。
app.post('/email/send', zValidator('json', emailSendDto), async (c) => {
	const uid = userId();
	const email = await emailService.send(c.req.valid('json'), uid);
	const sentList = Array.isArray(email) ? email : (email?.emails || []);
	notifyMailOpFromContext(c, { op: 'send', emailIds: sentList.map(e => e.emailId), userIds: [uid] });
	return c.json(result.ok(email));
});

// 设置已读状态。
app.put('/email/read', zValidator('json', emailReadDto), async (c) => {
	const uid = userId();
	const body = c.req.valid('json');
	await emailService.read(body, uid);
	notifyMailOpFromContext(c, { op: 'read', emailIds: body.emailIds, userIds: [uid] });
	return c.json(result.ok());
});

// 标为未读。
app.put('/email/unread', zValidator('json', emailIdsDto), async (c) => {
	const uid = userId();
	const body = c.req.valid('json');
	await emailService.unread(body, uid);
	notifyMailOpFromContext(c, { op: 'unread', emailIds: body.emailIds, userIds: [uid] });
	return c.json(result.ok());
});

// 导出邮件：1 封下 .eml，多封打成 zip；普通用户只导自己的，管理员可导全站的。
app.get('/email/export', zValidator('query', emailIdsDto), async (c) => {
	const uid = userId();
	const isAdmin = await checkAdmin(uid);
	const emailIds = c.req.valid('query').emailIds;
	if (emailIds.length === 0) {
		throw new BizError('请选择要导出的邮件', 400);
	}
	if (emailIds.length > MAX_EXPORT) {
		throw new BizError(`一次最多导出 ${MAX_EXPORT} 封`, 400);
	}
	const rows = await mailExportService.selectRows(emailIds, uid, isAdmin);
	if (rows.length === 0) {
		throw new BizError('没有可导出的邮件', 404);
	}
	const out = await mailExportService.export(rows);
	return downloadResponse(out.data, out.filename, out.contentType);
});

// 导入邮件：上传 .eml 或含 .eml 的 zip，导入到指定邮箱（须是自己的邮箱）。
app.post('/email/import', async (c) => {
	const uid = userId();
	const form = await c.req.formData();
	const accountId = Number(form.get('accountId'));
	const accountRow = await accountService.selectById(accountId);
	if (!accountRow || accountRow.userId !== uid) {
		throw new BizError('目标邮箱不存在', 404);
	}
	const files = form.getAll('files').filter((f): f is File => !!f && typeof f !== 'string' && typeof f.arrayBuffer === 'function');
	if (files.length === 0) {
		throw new BizError('请选择要导入的文件', 400);
	}
	const totalSize = files.reduce((sum, f) => sum + (f.size || 0), 0);
	if (totalSize > MAX_IMPORT_BYTES) {
		throw new BizError('上传文件总大小不能超过 25MB', 400);
	}
	const summary = await mailImportService.importFiles(files, accountRow, uid);
	return c.json(result.ok(summary));
});
