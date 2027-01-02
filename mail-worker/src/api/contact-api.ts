import app from '../hono/hono';
import { userId } from '../hono/context';
import contactService from '../service/contact-service';
import result from '../model/result';

app.get('/contact/list', async (c) => {
	const data = await contactService.list(c.req.query(), userId());
	return c.json(result.ok(data));
});

app.get('/contact/suggest', async (c) => {
	const data = await contactService.suggest(c.req.query(), userId());
	return c.json(result.ok(data));
});

app.post('/contact/add', async (c) => {
	const data = await contactService.add(await c.req.json(), userId());
	return c.json(result.ok(data));
});

app.put('/contact/update', async (c) => {
	await contactService.update(await c.req.json(), userId());
	return c.json(result.ok());
});

app.delete('/contact/delete', async (c) => {
	await contactService.delete(c.req.query(), userId());
	return c.json(result.ok());
});
