import { runWithContext, type WorkerEnv } from './hono/context';
import cache from './infra/cache';
import app from './hono/webs';
import { email } from './email/email';
import userService from './service/user-service';
import verifyRecordService from './service/verify-record-service';
import emailService from './service/email-service';
import r2Service from './service/r2-service';
import oauthService from './service/oauth-service';
import analysisService from './service/analysis-service';
import publicApi from './api/public-api';
import backupService from './service/backup-service';
import auditService from './service/audit-service';
import brandIconService from './service/brand-icon-service';
export { MailHub } from './websocket/hub'; // Durable Object 必须从 Worker 入口导出
export default {
	async fetch(req: Request, env: WorkerEnv, ctx: ExecutionContext) {

		const url = new URL(req.url)

		if (url.pathname === '/realtime' || url.pathname === '/proxy') {
			return publicApi.fetch(req, env, ctx);
		}

		// 品牌头像（fork 独有）：按发件域名取品牌 logo，Worker 代拉并边缘缓存。
		if (url.pathname === '/api/brand-icon') {
			return brandIconService.fetchIcon(url.searchParams);
		}

		// WebSocket（fork 路径 /api/realtime）：改写后走上游 publicApi 的校验与升级。
		if (url.pathname === '/api/realtime') {
			url.pathname = '/realtime';
			return publicApi.fetch(new Request(url.toString(), req), env, ctx);
		}

		if (url.pathname.startsWith('/api/')) {
			url.pathname = url.pathname.replace('/api', '')
			req = new Request(url.toString(), req)
			return app.fetch(req, env, ctx);
		}

		if (['/oss/', '/static/', '/attachments/'].some(prefix => url.pathname.startsWith(prefix))) {
			const key = url.pathname.slice(url.pathname.startsWith('/oss/') ? '/oss/'.length : 1);
			return runWithContext({ env, executionCtx: ctx }, async () => {
				const resp = await r2Service.toObjResp(key);
				return resp || new Response('Not Found', { status: 404 });
			});
		}

		return env.assets.fetch(req);
	},
	email,
	scheduled(controller: ScheduledController, env: WorkerEnv, ctx: ExecutionContext) {
		return runWithContext({ env, executionCtx: ctx }, async () => {
			if (controller.cron === '*/30 * * * *') {
				await analysisService.refreshEchartsCache();
				return;
			}

			await cache().clearExpired();
			await verifyRecordService.clearRecord();
			await userService.resetDaySendCount();
			await emailService.autoClean();
			// 垃圾清理失败不能中断后续任务（备份在最后，被拦会整晚没备份）；失败只记日志，下小时再清
			try {
				await emailService.cleanSpam();
			} catch (e) {
				console.error('Scheduled cleanSpam failed', e);
			}
			await auditService.cleanOld();
			await analysisService.refreshEchartsCache();
			await oauthService.clearNoBindOathUser();
			try {
				await backupService.runBackup();
			} catch (e) {
				console.error('Scheduled backup failed', e);
				// 备份本身抛错（如打包失败）时也提醒管理员；上传失败已在 runBackup 里提醒过
				await backupService.notifyBackupFailed(e instanceof Error ? e.message : String(e));
			}
		});
	}
};
