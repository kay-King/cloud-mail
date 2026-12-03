import app from '../hono/hono';
import result from '../model/result';
import settingService from '../service/setting-service';
import emailService from '../service/email-service';
import auditService from '../service/audit-service';
import userContext from "../security/user-context";
import verifyUtils from '../utils/verify-utils';
import { settingConst } from '../const/entity-const';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';

app.put('/setting/set', async (c) => {
	const body = await c.req.json();
	const snapshot = { ...body };
	const before = await settingService.query(c);
	await settingService.set(c, body);
	const changed = auditService.diffSettingLabels(before, snapshot);
	if (changed.length > 0) {
		const labels = changed.slice(0, 10).join('、') + (changed.length > 10 ? `等 ${changed.length} 项` : '');
		await auditService.logFor(c, { action: 'update_setting', targetType: 'setting', targetDesc: '系统设置', detail: `修改了：${labels}` });
	}
	return c.json(result.ok());
});

app.put('/setting/setGlobalForward', async (c) => {
	const { forwardEmail, forwardStatus, ruleType, ruleEmail, ruleMatch } = await c.req.json();
	const status = Number(forwardStatus) === settingConst.forwardStatus.OPEN
		? settingConst.forwardStatus.OPEN : settingConst.forwardStatus.CLOSE;
	const targets = (forwardEmail || '').split(',').map(s => s.trim()).filter(Boolean);
	if (status === settingConst.forwardStatus.OPEN) {
		if (targets.length === 0 || targets.some(e => !verifyUtils.isEmail(e))) {
			throw new BizError(t('notEmail'));
		}
	}
	const type = Number(ruleType) === settingConst.ruleType.RULE
		? settingConst.ruleType.RULE : settingConst.ruleType.ALL;
	const rules = (ruleEmail || '').split(',').map(s => s.trim()).filter(Boolean);
	if (type === settingConst.ruleType.RULE) {
		if (rules.length === 0 || rules.some(e => !verifyUtils.isEmail(e))) {
			throw new BizError(t('notEmail'));
		}
	}
	// 规则名单匹配方式：user=按用户登录邮箱，其余一律按收件邮箱地址（默认，与旧行为一致）
	const match = ruleMatch === 'user' ? 'user' : 'mailbox';
	// 关掉时也保留目标地址：提交了有效地址就存提交的，否则保留原来存的，下次打开不用重填
	const before = await settingService.query(c);
	const storedEmail = before?.globalForward?.forwardEmail || '';
	const keptEmail = targets.length > 0 && targets.every(e => verifyUtils.isEmail(e)) ? targets.join(',') : storedEmail;
	const values = {
		globalForward: {
			forwardEmail: status === settingConst.forwardStatus.OPEN ? targets.join(',') : keptEmail,
			forwardStatus: status,
			ruleType: type,
			ruleEmail: rules.join(','),
			ruleMatch: match
		}
	};
	await settingService.set(c, values);
	const changed = auditService.diffSettingLabels(before, { ...values });
	if (changed.length > 0) {
		const labels = changed.slice(0, 10).join('、') + (changed.length > 10 ? `等 ${changed.length} 项` : '');
		await auditService.logFor(c, { action: 'update_setting', targetType: 'setting', targetDesc: '系统设置', detail: `修改了：${labels}` });
	}
	if (status !== settingConst.forwardStatus.OPEN) {
		return c.json(result.ok({ verifyStatus: 'off' }));
	}
	if (!c.env.cf_routing_token || !c.env.cf_account_id) {
		return c.json(result.ok({ verifyStatus: 'no-token' }));
	}
	// 多个目标逐个验证，取最需要用户处理的那个状态
	const statuses = [];
	for (const target of targets) {
		statuses.push(await emailService.ensureDestinationVerified(c, target));
	}
	const priority = ['failed', 'added', 'exists', 'verified'];
	const verifyStatus = priority.find(p => statuses.includes(p)) || 'verified';
	return c.json(result.ok({ verifyStatus }));
});

app.get('/setting/query', async (c) => {
	const setting = await settingService.get(c);
	return c.json(result.ok(setting));
});

// Mailjet 账号识别：用已存的账号级密钥对向 Mailjet 查账号邮箱，供设置页弹窗展示；不返回密钥本身
app.get('/setting/mailjetAccount', async (c) => {
	const setting = await settingService.query(c);
	const mj = settingService.mailjetConfig(setting);
	if (!mj.apiKey || !mj.secretKey) {
		return c.json(result.ok({ configured: false, email: '' }));
	}
	try {
		const resp = await fetch('https://api.mailjet.com/v3/REST/user', {
			headers: { Authorization: 'Basic ' + btoa(mj.apiKey + ':' + mj.secretKey) }
		});
		if (!resp.ok) {
			return c.json(result.ok({ configured: true, email: '' }));
		}
		const data = await resp.json();
		const email = data?.Data?.[0]?.Email || '';
		return c.json(result.ok({ configured: true, email }));
	} catch {
		return c.json(result.ok({ configured: true, email: '' }));
	}
});

app.get('/setting/websiteConfig', async (c) => {
	const setting = await settingService.websiteConfig(c);
	return c.json(result.ok(setting));
})

app.put('/setting/setBackground', async (c) => {
	const key = await settingService.setBackground(c, await c.req.json());
	await auditService.logFor(c, { action: 'update_setting', targetType: 'setting', targetDesc: '登录背景', detail: '更换登录背景' });
	return c.json(result.ok(key));
});

app.delete('/setting/deleteBackground', async (c) => {
	await settingService.deleteBackground(c);
	await auditService.logFor(c, { action: 'update_setting', targetType: 'setting', targetDesc: '登录背景', detail: '删除登录背景' });
	return c.json(result.ok());
});

app.put('/setting/setBlacklist', async (c) => {
	const setting = await settingService.setBlacklist(c, await c.req.json());
	return c.json(result.ok(setting));
})

