import { zValidator } from '../hono/validator';
import { userDeleteDto, userSetPasswordDto, userStatusDto, userTypeDto, userListDto, userAddDto, userIdDto, userRestoreDto } from '../entity/dto/user';
import { userAccountsDto, accountIdDto } from '../entity/dto/account';
import app from '../hono/hono';
import userService from '../service/user-service';
import result from '../model/result';
import accountService from '../service/account-service';
import auditService from '../service/audit-service';
import { userConst } from '../const/entity-const';

// 用户管理接口。

// 删除记录。
app.delete('/user/delete', zValidator('query', userDeleteDto), async (c) => {
	const query = c.req.valid('query');
	const targets: string[] = [];
	for (const id of query.userIds) {
		const row = await userService.selectById(id);
		if (row) targets.push(row.email);
	}
	await userService.physicsDelete(query);
	if (targets.length > 0) {
		const targetDesc = targets.slice(0, 3).join('、') + (targets.length > 3 ? `等 ${targets.length} 位` : '');
		await auditService.logFor({ action: 'delete_user', targetType: 'user', targetDesc });
	}
	return c.json(result.ok());
});

// 重置用户密码。
app.put('/user/setPwd', zValidator('json', userSetPasswordDto), async (c) => {
	await userService.setPwd(c.req.valid('json'));
	return c.json(result.ok());
});

// 切换账号状态。
app.put('/user/setStatus', zValidator('json', userStatusDto), async (c) => {
	const body = c.req.valid('json');
	const target = await userService.selectById(body.userId);
	await userService.setStatus(body);
	const action = Number(body.status) === userConst.status.BAN ? 'disable_user' : 'enable_user';
	await auditService.logFor({ action, targetType: 'user', targetDesc: target?.email || `用户 ${body.userId}` });
	return c.json(result.ok());
});

// 更改用户角色。
app.put('/user/setType', zValidator('json', userTypeDto), async (c) => {
	await userService.setType(c.req.valid('json'));
	return c.json(result.ok());
});

// 查询列表。
app.get('/user/list', zValidator('query', userListDto), async (c) => {
	const data = await userService.list(c.req.valid('query'));
	return c.json(result.ok(data));
});

// 新增记录。
app.post('/user/add', zValidator('json', userAddDto), async (c) => {
	await userService.add(c.req.valid('json'));
	return c.json(result.ok());
});

// 重置发件配额。
app.put('/user/resetSendCount', zValidator('json', userIdDto), async (c) => {
	await userService.resetSendCount(c.req.valid('json'));
	return c.json(result.ok());
});

// 恢复记录。
app.put('/user/restore', zValidator('json', userRestoreDto), async (c) => {
	await userService.restore(c.req.valid('json'));
	return c.json(result.ok());
});

// 列出附属邮箱。
app.get('/user/allAccount', zValidator('query', userAccountsDto), async (c) => {
	const data = await accountService.allAccount(c.req.valid('query'));
	return c.json(result.ok(data));
});

// 彻底删除邮箱。
app.delete('/user/deleteAccount', zValidator('query', accountIdDto), async (c) => {
	await accountService.physicsDelete(c.req.valid('query'));
	return c.json(result.ok());
});


