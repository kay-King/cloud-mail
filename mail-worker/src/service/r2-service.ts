import { db, env } from '../hono/context';
import s3Service from './s3-service';
import settingService from './setting-service';
import kvObjService from './kv-obj-service';
import attCrypto from './att-crypto';
import webdavService from './webdav-service';
import { att } from '../entity/att';
import { eq } from 'drizzle-orm';
import { attConst, settingConst } from '../const/entity-const';
import { publicFileHeaders, buildContentDisposition } from '../utils/att-headers';

// 文件存储渠道选择（fork 版：显式选择 + 多存储读取兜底 + 附件加密 + WebDAV）。
export type StorageType = 'S3' | 'R2' | 'WebDAV' | 'KV';
type SettingLike = Parameters<typeof settingService.attStorage>[0];

const r2Service = {

	// 各存储类型是否配好（KV 永远可用）；供写入回落、读取兜底与删除清理共用
	readyTypes(setting: SettingLike) {
		const a = settingService.attStorage(setting);
		const s3Ready = !!(a.bucket && a.endpoint && a.s3AccessKey && a.s3SecretKey);
		const r2Ready = !!(env().r2 || this.r2ApiConfig(setting));
		const webdavReady = webdavService.isConfigured({
			url: a.webdavUrl, username: a.webdavUsername, password: a.webdavPassword
		});
		return { s3: s3Ready, r2: r2Ready, webdav: webdavReady, kv: true };
	},

	async storageType(setting?: SettingLike): Promise<StorageType> {

		setting = setting || await settingService.query();
		const ready = this.readyTypes(setting);
		const type = settingService.attStorage(setting).attStorageType || 's3';

		// 显式选择优先；所选类型不可用时按 S3 → R2 → WebDAV → KV 安全回落，保证读写不断
		if (type === 's3' && ready.s3) {
			return 'S3';
		}

		if (type === 'r2' && ready.r2) {
			return 'R2';
		}

		if (type === 'webdav' && ready.webdav) {
			return 'WebDAV';
		}

		if (type === 'kv') {
			return 'KV';
		}

		if (ready.s3) {
			return 'S3';
		}

		if (ready.r2) {
			return 'R2';
		}

		if (ready.webdav) {
			return 'WebDAV';
		}

		return 'KV';
	},

	// 附件 WebDAV 配置（三项齐全才可用）
	webdavConfig(setting: SettingLike) {
		const a = settingService.attStorage(setting);
		const config = {
			url: (a.webdavUrl || '').trim(),
			username: (a.webdavUsername || '').trim(),
			password: (a.webdavPassword || '').trim()
		};
		return webdavService.isConfigured(config) ? config : null;
	},

	// R2 的 S3 兼容 API 配置（网页里填的账号 ID + bucket + API 令牌），四项齐全才可用；
	// 返回 null 表示未配，走绑定或回落。endpoint 由账号 ID 固定拼出，region 恒为 auto。
	r2ApiConfig(setting: SettingLike) {
		const a = settingService.attStorage(setting);
		const accountId = (a.r2AccountId || '').trim();
		const bucket = (a.r2Bucket || '').trim();
		const s3AccessKey = (a.r2AccessKey || '').trim();
		const s3SecretKey = (a.r2SecretKey || '').trim();
		if (!(accountId && bucket && s3AccessKey && s3SecretKey)) {
			return null;
		}
		return {
			bucket,
			endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
			region: 'auto',
			s3AccessKey,
			s3SecretKey,
			// R2 标准用法是虚拟主机式（bucket 在域名里），不强制路径式
			forcePathStyle: settingConst.forcePathStyle.CLOSE,
		};
	},

	// R2 读写：有绑定走原生绑定，否则走 S3 兼容 API；两者都没有时返回 false
	async r2PutObj(key: string, content: string | ArrayBuffer | Uint8Array, metadata: R2HTTPMetadata): Promise<boolean> {
		if (env().r2) {
			await env().r2!.put(key, content, {
				httpMetadata: { ...metadata }
			});
			return true;
		}
		const config = this.r2ApiConfig(await settingService.query());
		if (!config) {
			return false;
		}
		await s3Service.putObj(key, content, metadata, config);
		return true;
	},

	async r2GetObj(key: string): Promise<Response | null> {
		if (env().r2) {
			const obj = await env().r2!.get(key);
			if (!obj) {
				return null;
			}
			return new Response(obj.body, {
				headers: {
					'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream',
					'Content-Disposition': obj.httpMetadata?.contentDisposition || null,
					'Cache-Control': obj.httpMetadata?.cacheControl || null
				} as HeadersInit
			});
		}
		const config = this.r2ApiConfig(await settingService.query());
		if (!config) {
			return null;
		}
		return await s3Service.getObj(key, config);
	},

	async r2Delete(key: string | string[]): Promise<boolean> {
		if (env().r2) {
			await env().r2!.delete(key);
			return true;
		}
		const config = this.r2ApiConfig(await settingService.query());
		if (!config) {
			return false;
		}
		await s3Service.deleteObj(key, config);
		return true;
	},

	async putObj(key: string, content: string | ArrayBuffer | Uint8Array, metadata: R2HTTPMetadata): Promise<void> {

		// 附件先在 Worker 里加密再上传，服务商只存密文；非附件 key 或未配密钥时原样透传
		content = await attCrypto.encrypt(key, content);

		const storageType = await this.storageType();

		if (storageType === 'KV') {
			await kvObjService.putObj(key, content, metadata);
		}

		if (storageType === 'R2') {
			await this.r2PutObj(key, content, metadata);
		}

		if (storageType === 'S3') {
			await s3Service.putObj(key, content, metadata);
		}

		if (storageType === 'WebDAV') {
			const config = this.webdavConfig(await settingService.query());
			await webdavService.putObj(config, key, content, metadata?.contentType);
		}

	},

	// S3/R2 API 找不到文件时抛 NoSuchKey 而不是返回 null，这里统一识别为“没找到”
	isNotFoundError(e: unknown): boolean {
		const failure = (e && typeof e === 'object' ? e : {}) as { $metadata?: { httpStatusCode?: number }; name?: string; Code?: string; code?: string };
		const status = failure.$metadata?.httpStatusCode;
		const code = failure.name || failure.Code || failure.code;
		return status === 404 || code === 'NoSuchKey' || code === 'NotFound';
	},

	// 在单个存储里读原始对象：找到返回 Response，找不到返回 null；
	// 非 404 的报错（如密钥失效）直接抛给调用方处理
	async getRawFrom(key: string, type: StorageType, setting: SettingLike): Promise<Response | null> {
		try {
			if (type === 'KV') {
				return await kvObjService.getObj(key);
			}
			if (type === 'R2') {
				return await this.r2GetObj(key);
			}
			if (type === 'S3') {
				return await s3Service.getObj(key);
			}
			if (type === 'WebDAV') {
				const config = this.webdavConfig(setting);
				if (!config) {
					return null;
				}
				return await webdavService.getObj(config, key);
			}
		} catch (e) {
			if (this.isNotFoundError(e)) {
				return null;
			}
			throw e;
		}
		return null;
	},

	// 返回存储侧原始 Response（不解密），供需要检查密文本身的场景使用；
	// 读取多存储兜底：先找当前存储，找不到依次试其他已配存储——切换存储后
	// 旧附件不用迁移，照常下载；新附件只写当前存储
	async getRawObj(key: string): Promise<Response | null> {
		const setting = await settingService.query();
		const current = await this.storageType(setting);
		const ready = this.readyTypes(setting);
		const order: StorageType[] = ['S3', 'R2', 'WebDAV', 'KV'];
		const types = [current, ...order.filter(t => t !== current && ready[t.toLowerCase() as keyof typeof ready])];

		let firstError: unknown = null;
		for (const type of types) {
			try {
				const resp = await this.getRawFrom(key, type, setting);
				if (resp) {
					return resp;
				}
			} catch (e) {
				if (!firstError) {
					firstError = e;
				}
			}
		}
		// 全都没找到：有真实报错就抛出来（不是 404），否则返回 null
		if (firstError) {
			throw firstError;
		}
		return null;
	},

	// 统一返回 Response（或 null），读取时自动解密；明文对象（无魔术头）直接透传
	async getObj(key: string): Promise<Response | null> {
		const resp = await this.getRawObj(key);

		if (!resp) {
			return null;
		}

		const plain = await attCrypto.decrypt(key, resp);
		const headers = new Headers(resp.headers);

		// 附件文件名不存对象元数据，下载时从 D1 按 key 查文件名再拼 Content-Disposition；
		// 查不到记录（如孤儿对象）时保留存储侧的头，下载不受影响
		if (attCrypto.isAttachmentKey(key)) {
			try {
				const rows = await db().select().from(att).where(eq(att.key, key)).all();
				if (rows.length > 0) {
					const attRow = rows.find(r => r.type === attConst.type.ATT && r.filename) || rows[0];
					if (attRow.type === attConst.type.ATT && attRow.filename) {
						headers.set('Content-Disposition', buildContentDisposition('attachment', attRow.filename));
					} else {
						headers.set('Content-Disposition', 'inline');
					}
				}
			} catch (e) {
				console.error('Failed to resolve attachment filename for', key, e);
			}
		}

		// 读时再做一次安全头兜底：修复前上传的旧对象元数据未经危险类型清洗，靠这里统一转 octet-stream + attachment，并补 nosniff 与 CSP sandbox（上游 fix 在各存储 getObj 里做，咱多存储统一走 getObj，放这里一次覆盖全部路径）
		const safeHeaders = publicFileHeaders({
			contentType: headers.get('Content-Type') ?? undefined,
			contentDisposition: headers.get('Content-Disposition') ?? undefined,
			cacheControl: headers.get('Cache-Control') ?? undefined
		});
		for (const [name, value] of Object.entries(safeHeaders)) {
			if (value !== undefined && value !== null) {
				headers.set(name, value);
			}
		}

		// decrypt 可能返回两种类型：解密后的 Uint8Array，或明文短路时原样返回的 Response；
		// Response 时传 body 流进新 Response，继续流式传输、不进内存
		return new Response(plain instanceof Response ? plain.body : plain, { headers });
	},

	/**
	 * Always returns a Response (or null if missing) so HTTP handlers
	 * can serve KV / R2 / S3 the same way.
	 */
	async toObjResp(key: string): Promise<Response | null> {
		try {
			return await this.getObj(key);
		} catch (e) {
			if (this.isNotFoundError(e)) {
				return null;
			}
			throw e;
		}
	},

	// 删除要清掉所有已配存储里的副本，否则读取兜底会把已删文件又找回来；
	// 各家独立 try/catch，一家失败不影响其他家；key 可传单个或数组
	async delete(key: string | string[]): Promise<void> {

		const keys = Array.isArray(key) ? key : [key];
		if (keys.length === 0) {
			return;
		}

		const setting = await settingService.query();
		const ready = this.readyTypes(setting);
		const order: StorageType[] = ['S3', 'R2', 'WebDAV', 'KV'];

		for (const type of order) {
			if (!ready[type.toLowerCase() as keyof typeof ready]) {
				continue;
			}
			try {
				if (type === 'KV') {
					await kvObjService.deleteObj(keys);
				} else if (type === 'R2') {
					await this.r2Delete(keys);
				} else if (type === 'S3') {
					await s3Service.deleteObj(keys);
				} else if (type === 'WebDAV') {
					const config = this.webdavConfig(setting);
					if (!config) {
						continue;
					}
					for (const k of keys) {
						await webdavService.deleteObj(config, k);
					}
				}
			} catch (e) {
				console.error('Failed to delete', keys, 'from', type, e);
			}
		}

	}

};
export default r2Service;
