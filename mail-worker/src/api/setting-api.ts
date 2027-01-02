import { env } from '../hono/context';
import { zValidator } from '../hono/validator';
import { z } from 'zod';
import { backgroundDto, blacklistDto } from '../entity/dto/setting';
import app from '../hono/hono';
import result from '../model/result';
import settingService from '../service/setting-service';
import emailService from '../service/email-service';
import auditService from '../service/audit-service';
import verifyUtils from '../utils/verify-utils';
import { settingConst } from '../const/entity-const';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';

// 系统配置接口（上游查询/背景/黑名单 + fork 审计、全局转发、Mailjet 账号识别）。
// /setting/set 不用上游 settingDto：fork 设置含 JSON 打包组对象（tgConfig、
// sendProviderConfig/domainSendProvider 等），createUpdateSchema 会把对象字段
// 判成非法或剥掉；这里宽松透传，合法性由 settingService.set 按原逻辑处理。

async function auditSettingChange(before: unknown, snapshot: Record<string, unknown>): Promise<void> {
	const changed = auditService.diffSettingLabels(before, snapshot);
	if (changed.length > 0) {
		const labels = changed.slice(0, 10).join('、') + (changed.length > 10 ? `等 ${changed.length} 项` : '');
		await auditService.logFor({ action: 'update_setting', targetType: 'setting', targetDesc: '系统设置', detail: `修改了：${labels}` });
	}
}

// 更新配置。
app.put('/setting/set', async (c) => {
	const body = await c.req.json();
	const snapshot = { ...body };
	const before = await settingService.query();
	await settingService.set(body);
	await auditSettingChange(before, snapshot);
	return c.json(result.ok());
});

// 全局转发设置（fork 独有）。
const globalForwardDto = z.object({
	forwardEmail: z.string().optional(),
	forwardStatus: z.union([z.number(), z.string()]).optional(),
	ruleType: z.union([z.number(), z.string()]).optional(),
	ruleEmail: z.string().optional(),
	ruleMatch: z.string().optional()
});

app.put('/setting/setGlobalForward', zValidator('json', globalForwardDto), async (c) => {
	const { forwardEmail, forwardStatus, ruleType, ruleEmail, ruleMatch } = c.req.valid('json');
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
	const before = await settingService.query();
	const storedEmail = settingService.globalForward(before).forwardEmail || '';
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
	await settingService.set(values);
	await auditSettingChange(before, { ...values });
	if (status !== settingConst.forwardStatus.OPEN) {
		return c.json(result.ok({ verifyStatus: 'off' }));
	}
	const bindings = env() as unknown as Record<string, unknown>;
	if (!bindings.cf_routing_token || !bindings.cf_account_id) {
		return c.json(result.ok({ verifyStatus: 'no-token' }));
	}
	// 多个目标逐个验证，取最需要用户处理的那个状态
	const statuses: string[] = [];
	for (const target of targets) {
		statuses.push(await emailService.ensureDestinationVerified(target));
	}
	const priority = ['failed', 'added', 'exists', 'verified'];
	const verifyStatus = priority.find(p => statuses.includes(p)) || 'verified';
	return c.json(result.ok({ verifyStatus }));
});

// 读取后台设置。
app.get('/setting/query', async (c) => {
	const setting = await settingService.get();
	return c.json(result.ok(setting));
});

// Mailjet 账号识别（fork 独有）：用已存的账号级密钥对向 Mailjet 查账号邮箱，
// 供设置页弹窗展示；不返回密钥本身。
app.get('/setting/mailjetAccount', async (c) => {
	// 逐对用已存密钥实时查 Mailjet 所属账号邮箱（不写死）；查不到时前端退回手动填写的 accountEmail
	const setting = await settingService.query();
	const { pairs } = settingService.mailjetConfig(setting);
	const out: Record<string, { email: string; manualEmail: string; domains: string[] }> = {};
	await Promise.all(Object.entries(pairs).map(async ([d, v]) => {
		let email = '';
		let domains: string[] = [];
		if (v.apiKey && v.secretKey) {
			const headers = { Authorization: 'Basic ' + btoa(v.apiKey + ':' + v.secretKey) };
			try {
				const resp = await fetch('https://api.mailjet.com/v3/REST/user', { headers });
				if (resp.ok) {
					const data = await resp.json() as { Data?: { Email?: string }[] };
					email = data?.Data?.[0]?.Email || '';
				}
			} catch { /* 查不到就留空，前端退回手动填写 */ }
			// 该账号在 Mailjet 已认证的域名（SPF/DKIM 均 OK，或有 *@域名 的 Active 发件人）
			try {
				const [dnsResp, senderResp] = await Promise.all([
					fetch('https://api.mailjet.com/v3/REST/dns', { headers }),
					fetch('https://api.mailjet.com/v3/REST/sender', { headers }),
				]);
				const ok = new Set<string>();
				if (dnsResp.ok) {
					const dns = await dnsResp.json() as { Data?: { Domain?: string; SPFStatus?: string; DKIMStatus?: string }[] };
					for (const item of dns?.Data || []) {
						if (item.Domain && item.SPFStatus === 'OK' && item.DKIMStatus === 'OK') ok.add(item.Domain);
					}
				}
				if (senderResp.ok) {
					const senders = await senderResp.json() as { Data?: { Status?: string; Email?: string }[] };
					for (const item of senders?.Data || []) {
						if (item.Status === 'Active' && typeof item.Email === 'string' && item.Email.startsWith('*@')) ok.add(item.Email.slice(2));
					}
				}
				domains = [...ok];
			} catch { /* 同上 */ }
		}
		out[d] = { email, manualEmail: v.accountEmail || '', domains };
	}));
	return c.json(result.ok({ pairs: out }));
});

// 读取公开配置。
app.get('/setting/websiteConfig', async (c) => {
	const setting = await settingService.websiteConfig();
	return c.json(result.ok(setting));
});

// 设置背景图。
app.put('/setting/setBackground', zValidator('json', backgroundDto), async (c) => {
	const key = await settingService.setBackground(c.req.valid('json'));
	await auditService.logFor({ action: 'update_setting', targetType: 'setting', targetDesc: '登录背景', detail: '更换登录背景' });
	return c.json(result.ok(key));
});

// 移除背景图。
app.delete('/setting/deleteBackground', async (c) => {
	await settingService.deleteBackground();
	await auditService.logFor({ action: 'update_setting', targetType: 'setting', targetDesc: '登录背景', detail: '删除登录背景' });
	return c.json(result.ok());
});

// 保存黑名单。
app.put('/setting/setBlacklist', zValidator('json', blacklistDto), async (c) => {
	const setting = await settingService.setBlacklist(c.req.valid('json'));
	return c.json(result.ok(setting));
});
