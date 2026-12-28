import app from '../hono/hono';
import folderService from '../service/folder-service';
import result from '../model/result';
import userContext from '../security/user-context';
import { notifyMailOpFromContext } from '../websocket/notify';

// 自定义文件夹（按邮箱账号分）：列表、新建、改名、删除、批量移动邮件
app.get('/folder/list', async (c) => {
	const data = await folderService.list(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.post('/folder/add', async (c) => {
	const data = await folderService.add(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.put('/folder/rename', async (c) => {
	await folderService.rename(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok());
});

app.put('/folder/sort', async (c) => {
	await folderService.sort(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok());
});

app.delete('/folder/delete', async (c) => {
	const data = await folderService.delete(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(data));
});

// 批量移动邮件：{ emailIds, folderId, accountId }，folderId=0 移回收件箱
app.post('/folder/move', async (c) => {
	const userId = userContext.getUserId(c);
	const body = await c.req.json();
	const data = await folderService.move(c, body, userId);
	notifyMailOpFromContext(c, { op: 'move', emailIds: body.emailIds, userIds: [userId] });
	return c.json(result.ok(data));
});
