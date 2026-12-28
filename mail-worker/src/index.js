import cache from './infra/cache';
import app from './hono/webs';
import { email } from './email/email';
import userService from './service/user-service';
import verifyRecordService from './service/verify-record-service';
import emailService from './service/email-service';
import r2Service from './service/r2-service';
import oauthService from './service/oauth-service';
import analysisService from './service/analysis-service';
import backupService from './service/backup-service';
import auditService from './service/audit-service';
import proxyService from './service/proxy-service';
import brandIconService from './service/brand-icon-service';
import { handleWsUpgrade } from './websocket/connect';
export { MailHub } from './websocket/hub'; // Durable Object 必须从 Worker 入口导出
export default {
	 async fetch(req, env, ctx) {

		const url = new URL(req.url)

		// 邮件图片代理：验证邮件正文包含目标 URL 后，由 Worker 代拉图片。
		if (url.pathname === '/proxy') {
			return proxyService.fetchImage({ env }, url.searchParams);
		}

		// 品牌头像：按发件域名取品牌 logo（Simple Icons），Worker 代拉并边缘缓存。
		if (url.pathname === '/api/brand-icon') {
			return brandIconService.fetchIcon(url.searchParams);
		}

		// WebSocket：浏览器连 /api/realtime，转到 MailHub Durable Object
		if (url.pathname === '/api/realtime') {
			return handleWsUpgrade(req, env);
		}

		if (url.pathname.startsWith('/api/')) {
			url.pathname = url.pathname.replace('/api', '')
			req = new Request(url.toString(), req)
			return app.fetch(req, env, ctx);
		}

		if (url.pathname.startsWith('/oss/')) {
			const key = url.pathname.slice('/oss/'.length);
			const resp = await r2Service.toObjResp({ env }, key);
			return resp || new Response('Not Found', { status: 404 });
		}

		 if (['/static/','/attachments/'].some(p => url.pathname.startsWith(p))) {
			 const resp = await r2Service.toObjResp({ env }, url.pathname.substring(1));
			 return resp || new Response('Not Found', { status: 404 });
		 }

		return env.assets.fetch(req);
	},
	email: email,
	async scheduled(c, env, ctx) {
		if (c.cron === '*/30 * * * *') {
			await analysisService.refreshEchartsCache({ env })
			return;
		}

		await cache({ env }).clearExpired();
		await verifyRecordService.clearRecord({ env })
		await userService.resetDaySendCount({ env })
		await emailService.completeReceiveAll({ env })
		await emailService.autoClean({ env })
		// 垃圾清理失败不能中断后续任务（备份在最后，被拦会整晚没备份）；失败只记日志，下小时再清
		try {
			await emailService.cleanSpam({ env })
		} catch (e) {
			console.error('Scheduled cleanSpam failed', e)
		}
		await auditService.cleanOld({ env })
		await analysisService.refreshEchartsCache({ env })
		await oauthService.clearNoBindOathUser({ env })
		try {
			await backupService.runBackup({ env })
		} catch (e) {
			console.error('Scheduled backup failed', e)
			// 备份本身抛错（如打包失败）时也提醒管理员；上传失败已在 runBackup 里提醒过
			await backupService.notifyBackupFailed({ env }, e.message || String(e))
		}
	},
};
