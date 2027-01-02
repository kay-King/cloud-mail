import { type PutObjectCommandInput, S3Client, PutObjectCommand, DeleteObjectsCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import settingService from './setting-service';
import domainUtils from '../utils/domain-uitls';
import { settingConst } from '../const/entity-const';
import { publicFileHeaders, buildContentDisposition } from '../utils/att-headers';

// S3 文件存储。override 为另一套 S3 兼容配置（如 R2 的 S3 API，fork），不传则用设置里的 S3 配置。
export interface S3Override {
	bucket?: string;
	region?: string;
	endpoint?: string;
	forcePathStyle?: number;
	s3AccessKey: string;
	s3SecretKey: string;
}

// B2 的 S3 接口不接受 Content-Disposition 里的非 ASCII 文件名（中文名会报 invalid b2-content-disposition），
// 非纯 ASCII 文件名改用 RFC 5987 编码，下载时浏览器能还原原名；编码核心与 r2-service 共用 buildContentDisposition
function sanitizeContentDisposition(disposition: string) {
	const match = disposition.match(/^(attachment|inline);\s*filename=(.*)$/i);
	if (!match) return disposition;
	const type = match[1].toLowerCase();
	let filename = match[2].trim();
	if (filename.startsWith('"') && filename.endsWith('"')) {
		filename = filename.slice(1, -1);
	}
	return buildContentDisposition(type, filename);
}

const s3Service = {

	// 写入文件和元数据。
	async putObj(key: string, content: string | ArrayBuffer | Uint8Array, metadata: R2HTTPMetadata, override?: S3Override): Promise<void> {

		const client = await this.client(override);

		const bucket = override?.bucket || settingService.attStorage(await settingService.query()).bucket;

		const obj: PutObjectCommandInput = { Bucket: bucket, Key: key, Body: content instanceof ArrayBuffer ? new Uint8Array(content) : content,
			CacheControl: metadata.cacheControl
		}

		if (metadata.cacheControl) {
			obj.CacheControl = metadata.cacheControl
		}

		if (metadata.contentDisposition) {
			obj.ContentDisposition = sanitizeContentDisposition(metadata.contentDisposition)
		}

		if (metadata.contentType) {
			obj.ContentType = metadata.contentType
		}

		await client.send(new PutObjectCommand(obj))
	},

	// 批量删除文件。
	async deleteObj(keys: string | string[], override?: S3Override): Promise<void> {

		if (typeof keys === 'string') {
			keys = [keys];
		}

		if (keys.length === 0) {
			return;
		}

		const client = await this.client(override);
		const bucket = override?.bucket || settingService.attStorage(await settingService.query()).bucket;


		client.middlewareStack.add(
			(next) => async (args) => {

				const request = args.request as { body: string; headers: Record<string, string> };
				const body = request.body;

				// 计算 MD5 校验和并转换为 Base64 编码
				const encoder = new TextEncoder();
				const data = encoder.encode(body);

				// 使用 Web Crypto API 计算 MD5 校验和
				const hashBuffer = await crypto.subtle.digest('MD5', data);
				const hashArray = new Uint8Array(hashBuffer);
				const contentMD5 = btoa(String.fromCharCode(...hashArray));

				request.headers["Content-MD5"] = contentMD5;

				return next(args);
			},
			{ step: "build", name: "inspectRequestMiddleware" }
		);


		await client.send(
			new DeleteObjectsCommand({
				Bucket: bucket,
				Delete: {
					Objects: keys.map(key => ({ Key: key }))
				}
			})
		);
	},

	// 构建文件下载响应。
	async getObj(key: string, override?: S3Override): Promise<Response> {
		const client = await this.client(override);
		const bucket = override?.bucket || settingService.attStorage(await settingService.query()).bucket;
		const result = await client.send(new GetObjectCommand({
			Bucket: bucket,
			Key: key
		}));

		return new Response(result.Body, {
			headers: publicFileHeaders({
				contentType: result.ContentType,
				contentDisposition: result.ContentDisposition,
				cacheControl: result.CacheControl
			})
		});
	},


	// 创建存储客户端。override 为另一套 S3 兼容配置（如 R2 的 S3 API），不传则用设置里的 S3 配置
	async client(override?: S3Override): Promise<S3Client> {
		if (override) {
			return new S3Client({
				region: override.region || 'auto',
				endpoint: domainUtils.toOssDomain(override.endpoint ?? '') || undefined,
				forcePathStyle: override.forcePathStyle === settingConst.forcePathStyle.OPEN,
				credentials: {
					accessKeyId: override.s3AccessKey,
					secretAccessKey: override.s3SecretKey,
				}
			});
		}
		const { region, endpoint, s3AccessKey, s3SecretKey, forcePathStyle } = settingService.attStorage(await settingService.query());
		return new S3Client({
			region: region || 'auto',
			endpoint: domainUtils.toOssDomain(endpoint) || undefined,
			forcePathStyle: forcePathStyle === settingConst.forcePathStyle.OPEN,
			credentials: {
				accessKeyId: s3AccessKey,
				secretAccessKey: s3SecretKey,
			}
		});
	}
}

export default s3Service
