import { db, userId } from '../hono/context';
import { auditLog, type AuditLog } from '../entity/audit-log';
import { and, desc, eq, gte, inArray, lt, lte, sql, type SQL } from 'drizzle-orm';
import userService from './user-service';
import settingService from './setting-service';

// 设置列名（camelCase）→ 中文标签；只列名，不记值，密钥类只显示名称
const SETTING_LABELS: Record<string, string> = {
	title: '网站标题',
	register: '开放注册',
	regKey: '邀请码注册',
	verifyConfig: '验证设置',
	receive: '收信',
	addEmail: '添加邮箱',
	manyEmail: '多邮箱',
	autoRefresh: '自动刷新',
	send: '发信',
	noticeConfig: '系统公告',
	tgConfig: 'TG 机器人',
	webhookConfig: 'Webhook 推送',
	syncDelete: '同步删除',
	autoCleanConfig: '自动清理',
	attEncrypt: '附件加密',
	attStorage: '附件存储',
	notifyFlags: '通知开关',
	notifyEmail: '系统通知邮箱',
	backupConfig: '备份设置',
	r2Domain: 'R2 域名',
	loginOpacity: '登录透明度',
	background: '登录背景',
	globalForward: '全局转发',
	blacklistConfig: '黑名单',
	aiCodeConfig: 'AI 识别',
	emailPrefixConfig: '邮箱前缀',
	loginVerifyConfig: '登录验证',
	loginDomain: '登录域名',
	noRecipient: '无收件人',
	resendTokens: 'Resend 密钥',
	sendkitTokens: 'Sendkit 密钥',
	brevoTokens: 'Brevo 密钥',
	mailjetConfig: 'Mailjet 密钥',
	siteKey: '验证 Site Key',
	secretKey: '验证 Secret Key',
	oauthConfig: '第三方登录',
};

function normalizeValue(v: unknown): string {
	if (v === undefined || v === null) return '';
	if (Array.isArray(v)) return v.join(',');
	if (typeof v === 'object') return JSON.stringify(v);
	return String(v);
}

const auditService = {

	// 记一条操作记录；内部吞掉一切异常，记日志绝不能拖垮主操作
	async log({ userId, userEmail, action, targetType = '', targetDesc = '', detail = '' }: {
		userId: number; userEmail?: string; action: string;
		targetType?: string; targetDesc?: string; detail?: string;
	}): Promise<void> {
		try {
			if (!userId || !action) return;
			await db().insert(auditLog).values({
				userId,
				userEmail: userEmail || '',
				action,
				targetType,
				targetDesc: String(targetDesc || '').slice(0, 500),
				detail: String(detail || '').slice(0, 2000),
				createTime: Date.now()
			}).run();
		} catch (e) {
			console.error('audit log failed', e);
		}
	},

	// handler 层专用：自动从当前登录用户取操作人信息
	async logFor({ action, targetType = '', targetDesc = '', detail = '' }: {
		action: string; targetType?: string; targetDesc?: string; detail?: string;
	}): Promise<void> {
		try {
			const uid = userId();
			const userRow = await userService.selectById(uid);
			await this.log({ userId: uid, userEmail: userRow?.email || '', action, targetType, targetDesc, detail });
		} catch (e) {
			console.error('audit log failed', e);
		}
	},

	// 对比设置保存前后的值，返回变化的列中文标签（只列名，不含值）
	diffSettingLabels(before: unknown, params: Record<string, unknown> | null | undefined): string[] {
		const labels: string[] = [];
		if (!before || !params) return labels;
		const beforeObj = before as Record<string, unknown>;
		for (const key of Object.keys(params)) {
			// before 里没有的键说明是新增的设置项，按有变化记（审计宁可多记不少记）
			if (!(key in beforeObj)) {
				labels.push(SETTING_LABELS[key] || key);
				continue;
			}
			const pv = params[key], bv = beforeObj[key];
			if (pv && typeof pv === 'object' && !Array.isArray(pv) && bv && typeof bv === 'object' && !Array.isArray(bv)) {
				// JSON 打包列：只比较请求里带了的键，缺的键按未改处理（密钥类字段前端会删掉不发，整对象比会误报）
				let changed = false;
				for (const k of Object.keys(pv)) {
					if (normalizeValue((bv as Record<string, unknown>)[k]) !== normalizeValue((pv as Record<string, unknown>)[k])) {
						changed = true;
						break;
					}
				}
				if (changed) labels.push(SETTING_LABELS[key] || key);
			} else if (normalizeValue(bv) !== normalizeValue(pv)) {
				labels.push(SETTING_LABELS[key] || key);
			}
		}
		return labels;
	},

	async list(params: {
		num?: string | number; size?: string | number; userEmail?: string;
		action?: string; startTime?: string | number; endTime?: string | number;
	}): Promise<{ list: AuditLog[]; total: number }> {
		let { num, size } = params;
		const { userEmail, action, startTime, endTime } = params;
		size = Math.min(Math.max(Number(size) || 20, 1), 100);
		num = Math.max(Number(num) || 1, 1);
		const conditions: SQL[] = [];
		if (userEmail) {
			conditions.push(sql`instr(lower(${auditLog.userEmail}), lower(${String(userEmail)})) > 0`);
		}
		if (action) {
			conditions.push(eq(auditLog.action, action));
		}
		const start = Number(startTime);
		if (!isNaN(start) && start > 0) {
			conditions.push(gte(auditLog.createTime, start));
		}
		const end = Number(endTime);
		if (!isNaN(end) && end > 0) {
			conditions.push(lte(auditLog.createTime, end));
		}
		const where = conditions.length > 0 ? and(...conditions) : undefined;
		const totalRow = await db().select({ total: sql<number>`count(*)` }).from(auditLog).where(where).get();
		const list = await db().select().from(auditLog).where(where)
			.orderBy(desc(auditLog.createTime), desc(auditLog.logId))
			.limit(size).offset((num - 1) * size).all();
		return { list, total: totalRow?.total || 0 };
	},

	// 按 id 删除指定记录（删操作记录本身不记日志）
	async deleteByIds(ids: number | number[]): Promise<{ deleted: number }> {
		const list = (Array.isArray(ids) ? ids : [ids]).map(Number).filter(n => Number.isInteger(n) && n > 0);
		if (list.length === 0) return { deleted: 0 };
		const res = await db().delete(auditLog).where(inArray(auditLog.logId, list)).run();
		return { deleted: (res as { changes?: number })?.changes || 0 };
	},

	// 清空全部记录
	async clearAll(): Promise<{ deleted: number }> {
		const res = await db().delete(auditLog).run();
		return { deleted: (res as { changes?: number })?.changes || 0 };
	},

	// 定时清理：删除超过保留天数的操作记录；0 = 不自动清理（照邮件自动清理的做法）
	async cleanOld(): Promise<{ deleted: number }> {
		try {
			const settingRow = await settingService.query();
			const days = Number(settingService.autoCleanConfig(settingRow).auditCleanDays);
			if (!days || days <= 0) return { deleted: 0 };
			const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
			const res = await db().delete(auditLog).where(lt(auditLog.createTime, cutoff)).run();
			return { deleted: (res as { changes?: number })?.changes || 0 };
		} catch (e) {
			console.error('audit clean failed', e);
			return { deleted: 0 };
		}
	},
};

export default auditService;
