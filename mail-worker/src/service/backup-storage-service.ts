// 备份专用存储：四种目的地（与附件存储相互独立）。
// - s3：用备份设置里的 S3 兼容服务商配置。
// - r2：部署时绑了 R2 bucket 走原生绑定，否则走备份设置里填的 R2 S3 兼容 API。
// - webdav：用备份设置里填的 WebDAV 服务器（坚果云、Nextcloud、群晖等）。
// - kv：直接存到 Cloudflare KV（与系统共用同一个 KV 命名空间），不用填任何配置；
//      单个备份最大 25MB（KV 单值上限），超了会抛错，由调用方按上传失败处理。
// KV 是兜底：所选类型没配好时自动走 KV，保证部署完不用填任何东西就能自动备份。
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { env, kv } from '../hono/context';
import settingService from './setting-service';
import webdavService from './webdav-service';
import domainUtils from '../utils/domain-uitls';
import { settingConst } from '../const/entity-const';

export interface BackupStorageConfig {
	type: string;
	bucket: string;
	region: string;
	endpoint: string;
	accessKey: string;
	secretKey: string;
	forcePathStyle: number;
	r2AccountId: string;
	r2Bucket: string;
	r2AccessKey: string;
	r2SecretKey: string;
	webdavUrl: string;
	webdavUsername: string;
	webdavPassword: string;
}

interface S3Override {
	region?: string;
	endpoint?: string;
	accessKey?: string;
	secretKey?: string;
	forcePathStyle?: number;
}

const backupStorageService = {

	async config(): Promise<BackupStorageConfig> {
		const setting = await settingService.query();
		const b = settingService.backupConfig(setting);
		return {
			type: b.backupType || 's3',
			bucket: b.backupBucket,
			region: b.backupRegion,
			endpoint: b.backupEndpoint,
			accessKey: b.backupS3AccessKey,
			secretKey: b.backupS3SecretKey,
			forcePathStyle: b.backupForcePathStyle,
			r2AccountId: b.backupR2AccountId,
			r2Bucket: b.backupR2Bucket,
			r2AccessKey: b.backupR2AccessKey,
			r2SecretKey: b.backupR2SecretKey,
			webdavUrl: b.backupWebdavUrl,
			webdavUsername: b.backupWebdavUsername,
			webdavPassword: b.backupWebdavPassword
		};
	},

	s3Ready(cfg: BackupStorageConfig): boolean {
		return !!(cfg.bucket && cfg.endpoint && cfg.accessKey && cfg.secretKey);
	},

	r2ApiConfig(cfg: BackupStorageConfig): { bucket: string; endpoint: string; region: string; accessKey: string; secretKey: string } | null {
		const accountId = (cfg.r2AccountId || '').trim();
		const bucket = (cfg.r2Bucket || '').trim();
		const accessKey = (cfg.r2AccessKey || '').trim();
		const secretKey = (cfg.r2SecretKey || '').trim();
		if (!(accountId && bucket && accessKey && secretKey)) {
			return null;
		}
		return {
			bucket,
			endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
			region: 'auto',
			accessKey,
			secretKey
		};
	},

	webdavConfig(cfg: BackupStorageConfig) {
		const config = {
			url: (cfg.webdavUrl || '').trim(),
			username: (cfg.webdavUsername || '').trim(),
			password: (cfg.webdavPassword || '').trim()
		};
		return webdavService.isConfigured(config) ? config : null;
	},

	// 实际生效的目的地：所选类型配好了就用它，否则兜底 KV
	async effectiveType(): Promise<string> {
		const cfg = await this.config();
		if (cfg.type === 's3' && this.s3Ready(cfg)) return 's3';
		if (cfg.type === 'r2' && (env().r2 || this.r2ApiConfig(cfg))) return 'r2';
		if (cfg.type === 'webdav' && this.webdavConfig(cfg)) return 'webdav';
		return 'kv';
	},

	// KV 永远可用，所以备份服务商永远算已配置
	async isConfigured(): Promise<boolean> {
		return true;
	},

	async client(override?: S3Override | null): Promise<S3Client> {
		const cfg = await this.config();
		const conf = override || {
			region: cfg.region,
			endpoint: cfg.endpoint,
			accessKey: cfg.accessKey,
			secretKey: cfg.secretKey,
			forcePathStyle: cfg.forcePathStyle
		};
		return new S3Client({
			region: conf.region || 'auto',
			endpoint: domainUtils.toOssDomain(conf.endpoint) || undefined,
			forcePathStyle: conf.forcePathStyle === settingConst.forcePathStyle.OPEN,
			credentials: {
				accessKeyId: conf.accessKey ?? '',
				secretAccessKey: conf.secretKey ?? '',
			}
		});
	},

	// 返回实际存到的目的地类型，调用方记进备份清单；读/删时按条目记录的类型走，
	// 切换备份类型后旧备份仍找得到（见 backup-service.runBackup/downloadLatest）
	async putObj(key: string, content: Uint8Array): Promise<string> {
		const type = await this.effectiveType();
		if (type === 'kv') {
			await kv().put(key, content);
			return type;
		}
		if (type === 'webdav') {
			const cfg = await this.config();
			await webdavService.putObj(this.webdavConfig(cfg), key, content);
			return type;
		}
		if (type === 'r2') {
			if (env().r2) {
				await env().r2!.put(key, content, {
					httpMetadata: { contentType: 'application/octet-stream' }
				});
				return type;
			}
			const cfg = await this.config();
			const r2 = this.r2ApiConfig(cfg);
			const client = await this.client({ ...r2, forcePathStyle: settingConst.forcePathStyle.CLOSE });
			await client.send(new PutObjectCommand({
				Bucket: r2!.bucket,
				Key: key,
				Body: content,
				ContentType: 'application/octet-stream'
			}));
			return type;
		}
		const cfg = await this.config();
		const client = await this.client();
		await client.send(new PutObjectCommand({
			Bucket: cfg.bucket,
			Key: key,
			Body: content,
			ContentType: 'application/octet-stream'
		}));
		return type;
	},

	// type：清单条目记录的存入时目的地；不传（旧条目没有 type 字段）时回落到当前生效类型
	async getObj(key: string, type?: string): Promise<Uint8Array | null> {
		type = type || await this.effectiveType();
		if (type === 'kv') {
			const buf = await kv().get(key, 'arrayBuffer');
			return buf ? new Uint8Array(buf) : null;
		}
		if (type === 'webdav') {
			const cfg = await this.config();
			const res = await webdavService.getObj(this.webdavConfig(cfg), key);
			return res ? new Uint8Array(await res.arrayBuffer()) : null;
		}
		if (type === 'r2' && env().r2) {
			const obj = await env().r2!.get(key);
			return obj ? new Uint8Array(await obj.arrayBuffer()) : null;
		}
		const cfg = await this.config();
		let bucket = cfg.bucket;
		let client = await this.client();
		if (type === 'r2') {
			const r2 = this.r2ApiConfig(cfg);
			bucket = r2!.bucket;
			client = await this.client({ ...r2, forcePathStyle: settingConst.forcePathStyle.CLOSE });
		}
		try {
			const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
			return new Uint8Array(await (out.Body as { arrayBuffer(): Promise<ArrayBuffer> }).arrayBuffer());
		} catch (e) {
			const failure = e as { name?: string; $metadata?: { httpStatusCode?: number } };
			if (failure.name === 'NoSuchKey' || failure.$metadata?.httpStatusCode === 404) return null;
			throw e;
		}
	},

	// type：清单条目记录的存入时目的地；不传（旧条目没有 type 字段）时回落到当前生效类型
	async deleteObj(key: string, type?: string): Promise<void> {
		type = type || await this.effectiveType();
		if (type === 'kv') {
			await kv().delete(key);
			return;
		}
		if (type === 'webdav') {
			const cfg = await this.config();
			await webdavService.deleteObj(this.webdavConfig(cfg), key);
			return;
		}
		if (type === 'r2' && env().r2) {
			await env().r2!.delete(key);
			return;
		}
		const cfg = await this.config();
		let bucket = cfg.bucket;
		let client = await this.client();
		if (type === 'r2') {
			const r2 = this.r2ApiConfig(cfg);
			bucket = r2!.bucket;
			client = await this.client({ ...r2, forcePathStyle: settingConst.forcePathStyle.CLOSE });
		}
		await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
	}
};

export default backupStorageService;
