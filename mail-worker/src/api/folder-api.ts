import { userId } from '../hono/context';
import { zValidator } from '../hono/validator';
import { z } from 'zod';
import { cursor, id, ids } from '../entity/dto/common';
import app from '../hono/hono';
import folderService from '../service/folder-service';
import result from '../model/result';
import { notifyMailOpFromContext } from '../websocket/notify';

// 自定义文件夹接口（fork 版：按邮箱账号分，替代上游按用户分的 save/update/email-move）。
// 参数校验放宽对齐现有前端：accountId 必填，direction 等由 service 判断。

const folderListDto = z.object({
	accountId: id
});

const folderAddDto = z.object({
	accountId: id,
	name: z.string()
});

const folderRenameDto = z.object({
	folderId: id,
	name: z.string()
});

const folderSortDto = z.object({
	folderId: id,
	direction: z.string()
});

const folderDeleteDto = z.object({
	folderId: id
});

// 批量移动邮件：{ emailIds, folderId, accountId }，folderId=0 移回收件箱。
const folderMoveDto = z.object({
	accountId: id,
	folderId: cursor,
	emailIds: ids
});

// 文件夹列表（当前账号的）。
app.get('/folder/list', zValidator('query', folderListDto), async (c) => {
	const data = await folderService.list(c.req.valid('query'), userId());
	return c.json(result.ok(data));
});

// 新建文件夹。
app.post('/folder/add', zValidator('json', folderAddDto), async (c) => {
	const data = await folderService.add(c.req.valid('json'), userId());
	return c.json(result.ok(data));
});

// 重命名文件夹。
app.put('/folder/rename', zValidator('json', folderRenameDto), async (c) => {
	await folderService.rename(c.req.valid('json'), userId());
	return c.json(result.ok());
});

// 调整文件夹顺序。
app.put('/folder/sort', zValidator('json', folderSortDto), async (c) => {
	await folderService.sort(c.req.valid('json'), userId());
	return c.json(result.ok());
});

// 删除文件夹（邮件回收件箱）。
app.delete('/folder/delete', zValidator('query', folderDeleteDto), async (c) => {
	const data = await folderService.delete(c.req.valid('query'), userId());
	return c.json(result.ok(data));
});

// 批量移动邮件，成功后广播给其它设备同步列表。
app.post('/folder/move', zValidator('json', folderMoveDto), async (c) => {
	const uid = userId();
	const body = c.req.valid('json');
	const data = await folderService.move(body, uid);
	notifyMailOpFromContext(c, { op: 'move', emailIds: body.emailIds, userIds: [uid] });
	return c.json(result.ok(data));
});
