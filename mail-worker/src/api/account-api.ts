import { userId } from '../hono/context';
import { zValidator } from '../hono/validator';
import { accountListDto, accountIdDto, accountAddDto, accountNameDto } from '../entity/dto/account';
import { z } from 'zod';
import { flag, id } from '../entity/dto/common';
import app from '../hono/hono';
import accountService from '../service/account-service';
import result from '../model/result';

// 邮箱账号接口。

// 查询列表。
app.get('/account/list', zValidator('query', accountListDto), async (c) => {
	const list = await accountService.list(c.req.valid('query'), userId());
	return c.json(result.ok(list));
});

// 删除记录。
app.delete('/account/delete', zValidator('query', accountIdDto), async (c) => {
	await accountService.delete(c.req.valid('query'), userId());
	return c.json(result.ok());
});

// 新增记录。
app.post('/account/add', zValidator('json', accountAddDto), async (c) => {
	const account = await accountService.add(c.req.valid('json'), userId());
	return c.json(result.ok(account));
});

// 修改显示名称。
app.put('/account/setName', zValidator('json', accountNameDto), async (c) => {
	await accountService.setName(c.req.valid('json'), userId());
	return c.json(result.ok());
});

// 设置转发（fork 独有）：字段都放宽 optional，合法性由 service 按原逻辑判断。
const accountForwardDto = z.object({
	accountId: id,
	forwardEmail: z.string().optional(),
	forwardStatus: flag.optional(),
	forwardRuleFrom: z.string().optional(),
	forwardRuleSubject: z.string().optional(),
	applyToAll: z.boolean().optional()
});

app.put('/account/setForward', zValidator('json', accountForwardDto), async (c) => {
	const forwardResult = await accountService.setForward(c.req.valid('json'), userId());
	return c.json(result.ok(forwardResult));
});

// 切换全部收件。
app.put('/account/setAllReceive', zValidator('json', accountIdDto), async (c) => {
	await accountService.setAllReceive(c.req.valid('json'), userId());
	return c.json(result.ok());
});

// 置顶邮箱。
app.put('/account/setAsTop', zValidator('json', accountIdDto), async (c) => {
	await accountService.setAsTop(c.req.valid('json'), userId());
	return c.json(result.ok());
});
