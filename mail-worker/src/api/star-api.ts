import { userId } from '../hono/context';
import { zValidator } from '../hono/validator';
import { emailIdDto, starListDto } from '../entity/dto/email';
import app from '../hono/hono';
import starService from '../service/star-service';
import result from '../model/result';
import { notifyMailOpFromContext } from '../websocket/notify';

// 星标接口。

// 新增记录。
app.post('/star/add', zValidator('json', emailIdDto), async (c) => {
	const uid = userId();
	const body = c.req.valid('json');
	await starService.add(body, uid);
	notifyMailOpFromContext(c, { op: 'star', emailIds: [body.emailId], userIds: [uid] });
	return c.json(result.ok());
});

// 查询列表。
app.get('/star/list', zValidator('query', starListDto), async (c) => {
	const data = await starService.list(c.req.valid('query'), userId());
	return c.json(result.ok(data));
});

// 取消星标。
app.delete('/star/cancel', zValidator('query', emailIdDto), async (c) => {
	const uid = userId();
	const query = c.req.valid('query');
	await starService.cancel(query, uid);
	notifyMailOpFromContext(c, { op: 'unstar', emailIds: [query.emailId], userIds: [uid] });
	return c.json(result.ok());
});
