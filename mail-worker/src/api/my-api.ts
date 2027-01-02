import { userId } from '../hono/context';
import { zValidator } from '../hono/validator';
import { userPasswordDto } from '../entity/dto/user';
import app from '../hono/hono';
import userService from '../service/user-service';
import result from '../model/result';

// 个人资料接口。

// 获取当前用户资料。
app.get('/my/loginUserInfo', async (c) => {
	const user = await userService.loginUserInfo(userId());
	return c.json(result.ok(user));
});

// 修改个人密码。
app.put('/my/resetPassword', zValidator('json', userPasswordDto), async (c) => {
	await userService.resetPassword(c.req.valid('json'), userId());
	return c.json(result.ok());
});

// 个人垃圾邮件黑名单（fork 独有）。
app.get('/my/spam-blocklist', async (c) => {
	const data = await userService.getSpamBlocklist(userId());
	return c.json(result.ok(data));
});

app.put('/my/spam-blocklist', async (c) => {
	await userService.setSpamBlocklist(await c.req.json(), userId());
	return c.json(result.ok());
});

// 侧边栏配置（fork 独有）。
app.get('/my/sidebar-config', async (c) => {
	const data = await userService.getSidebarConfig(userId());
	return c.json(result.ok(data));
});

app.put('/my/sidebar-config', async (c) => {
	const data = await userService.setSidebarConfig(await c.req.json(), userId());
	return c.json(result.ok(data));
});

// 侧边栏未读数（fork 独有）。
app.get('/my/sidebar-unread', async (c) => {
	const data = await userService.getSidebarUnread(userId());
	return c.json(result.ok(data));
});

// 删除记录。
app.delete('/my/delete', async (c) => {
	await userService.delete(userId());
	return c.json(result.ok());
});


