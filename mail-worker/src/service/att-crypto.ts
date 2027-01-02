// 附件客户端加密：上传到对象存储前在 Worker 里用 AES-256-GCM 加密，
// 下载时解密，服务商只能看到密文。
//
// 钥匙管理（用户不用手动填钥匙）：
// - 当前钥匙存在 KV 里（att-current-key:），第一次需要加密时 Worker 自己
//   随机生成一把（32 字节），存进 KV；以后一直用它。
// - 旧部署的 Worker secret ATTACH_ENCRYPTION_KEY 只作迁移来源：KV 里还没
//   有当前钥匙时，第一次用到就把 secret 的值搬进 KV，以后以 KV 为主；
//   secret 留着当后备，删了也不影响（KV 里已有钥匙时 secret 不再被读）。
// - 每次换钥匙，旧钥匙自动记进 KV 钥匙历史（att-key-history:，新在前）。
//   旧附件一直用旧钥匙解，不做重加密迁移。
// - 怀疑泄露时，管理员在设置页点「重新生成」，Worker 生成一把新钥匙当
//   当前钥匙，旧钥匙进历史，旧附件不受影响。
// - 设置里的 attEncrypt 开关（默认开）控制是否加密：关掉后新附件明文存储，
//   已加密的旧附件照常解密。
//
// 密文格式 v2（当前）：'CMA2'(4 字节) + 钥匙标记(8 字节，钥匙 SHA-256 前 8 字节)
// + IV(12 字节随机) + ciphertext + GCM tag(16 字节，WebCrypto 追加在密文末尾)。
// 标记让解密时直接找到对应的钥匙，不用逐个试。
// 密文格式 v1（旧对象）：'CMA1'(4 字节) + IV(12 字节) + ciphertext + tag，无标记，
// 解密时按历史从新到旧逐个试。
//
// 只加密 attachments/ 前缀的对象（邮件附件与正文内嵌图）；static/ 等其他
// 前缀（如登录页背景图）不加密，避免影响公开访问与缓存语义。
//
// 注意：钥匙存在 KV 里，CF 账号能读 KV 的人就能看到钥匙——本部署的邮件正文
// 与发信 key 本来就明文在 CF 里，这套加密防的是对象存储服务商，不是 CF。
import { env, kv } from '../hono/context';
import constant from '../const/constant';
import KvConst from '../const/kv-const';

const MAGIC_V1 = 'CMA1';
const MAGIC_V2 = 'CMA2';
const MAGIC_V1_BYTES = new TextEncoder().encode(MAGIC_V1);
const MAGIC_V2_BYTES = new TextEncoder().encode(MAGIC_V2);
const KEY_ID_LEN = 8;
const IV_LEN = 12;
const KEY_LEN = 32;
const MAX_HISTORY = 20; // 安全上限；钥匙只增不减，轮换次数到不了这个数

// 按 base64 字面值缓存 CryptoKey，换密钥后新值自动走新缓存项
const keyCache = new Map<string, CryptoKey>();
// 按 base64 字面值缓存钥匙标记（SHA-256 前 8 字节）
const keyIdCache = new Map<string, Uint8Array>();

function base64ToBytes(base64: string): Uint8Array {
	if (typeof Buffer !== 'undefined') {
		return new Uint8Array(Buffer.from(base64, 'base64'));
	}
	const bin = atob(base64);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) {
		bytes[i] = bin.charCodeAt(i);
	}
	return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
	if (typeof Buffer !== 'undefined') {
		return Buffer.from(bytes).toString('base64');
	}
	let bin = '';
	for (let i = 0; i < bytes.length; i++) {
		bin += String.fromCharCode(bytes[i]);
	}
	return btoa(bin);
}

function generateKeyB64(): string {
	return bytesToBase64(crypto.getRandomValues(new Uint8Array(KEY_LEN)));
}

// 存当前钥匙：写失败直接抛错，绝不能吞掉——用一把没落盘的钥匙加密，
// 附件会永久解不开（decrypt 在当前钥匙 + 历史里都找不到）。调用方（加密/轮换）
// 收到错误后本次操作直接失败，附件不入库、钥匙不切换。
async function setCurrentKey(b64: string): Promise<void> {
	await kv().put(KvConst.ATT_CURRENT_KEY, b64);
}

// 只读当前钥匙，不生成、不写 KV（供解密与状态查询用，避免读操作产生副作用）
async function readCurrentKeyB64(): Promise<string | null> {
	try {
		const kvKey = await kv().get(KvConst.ATT_CURRENT_KEY);
		if (kvKey) {
			return kvKey;
		}
	} catch (e) {
		console.error('Failed to read attachment current key', e);
	}
	return env().ATTACH_ENCRYPTION_KEY || null;
}

// 取当前钥匙：KV 里有就用 KV 的；没有则把 secret 搬进 KV（旧部署迁移）；
// 两者都没有就随机生成一把存进 KV。存 KV 失败时抛错（setCurrentKey 不再吞错），
// 调用方加密直接失败，不会用没落盘的钥匙加密。
async function getCurrentKeyB64(): Promise<string> {
	let kvKey: string | null = null;
	try {
		kvKey = await kv().get(KvConst.ATT_CURRENT_KEY);
	} catch (e) {
		console.error('Failed to read attachment current key', e);
	}
	if (kvKey) {
		return kvKey;
	}
	const secret = env().ATTACH_ENCRYPTION_KEY || null;
	if (secret) {
		await setCurrentKey(secret);
		await ensureKeyRecorded(secret);
		return secret;
	}
	const generated = generateKeyB64();
	await setCurrentKey(generated);
	await ensureKeyRecorded(generated);
	return generated;
}

async function importKeyFromB64(b64: string): Promise<CryptoKey> {
	if (!keyCache.has(b64)) {
		const raw = base64ToBytes(b64);
		if (raw.length !== KEY_LEN) {
			throw new Error('ATTACH_ENCRYPTION_KEY must be 32 bytes (base64)');
		}
		keyCache.set(b64, await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']));
	}
	return keyCache.get(b64)!;
}

// 钥匙标记：钥匙 SHA-256 的前 8 字节，写进密文头，供解密时定位钥匙
async function keyIdBytes(b64: string): Promise<Uint8Array> {
	if (!keyIdCache.has(b64)) {
		const digest = await crypto.subtle.digest('SHA-256', base64ToBytes(b64));
		keyIdCache.set(b64, new Uint8Array(digest).slice(0, KEY_ID_LEN));
	}
	return keyIdCache.get(b64)!;
}

// 钥匙指纹（SHA-256 前 8 位 hex），只用于展示与日志，绝不记钥匙本身
async function fingerprint(b64: string): Promise<string> {
	const id = await keyIdBytes(b64);
	return Array.from(id.slice(0, 4)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) {
		return false;
	}
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) {
			return false;
		}
	}
	return true;
}

// 钥匙历史：base64 数组，新在前；读不到时返回 []，不让 KV 故障拖垮加解密
async function getHistory(): Promise<string[]> {
	try {
		const list = await kv().get<unknown>(KvConst.ATT_KEY_HISTORY, { type: 'json' });
		if (!Array.isArray(list)) {
			return [];
		}
		return list.filter((x): x is string => typeof x === 'string' && x.length > 0);
	} catch (e) {
		console.error('Failed to read attachment key history', e);
		return [];
	}
}

async function setHistory(list: string[]): Promise<void> {
	await kv().put(KvConst.ATT_KEY_HISTORY, JSON.stringify(list.slice(0, MAX_HISTORY)));
}

// 当前钥匙还没记进历史就记一笔；返回记录后的历史。记不上也不影响本次加解密
async function ensureKeyRecorded(b64: string | null): Promise<string[]> {
	if (!b64) {
		return getHistory();
	}
	try {
		const history = await getHistory();
		if (history.includes(b64)) {
			return history;
		}
		history.unshift(b64);
		await setHistory(history);
		return history;
	} catch (e) {
		console.error('Failed to record attachment key', e);
		return [];
	}
}

// 附件加密开关：读 KV 里的设置缓存；缺字段或读不到时默认开启（保持现有行为）
async function isEncryptionEnabled(): Promise<boolean> {
	try {
		const setting = await kv().get<{ attEncrypt?: number | null }>(KvConst.SETTING, { type: 'json' });
		if (!setting || setting.attEncrypt === undefined || setting.attEncrypt === null) {
			return true;
		}
		return setting.attEncrypt !== 0;
	} catch (e) {
		console.error('Failed to read attachment encryption setting', e);
		return true;
	}
}

function isAttachmentKey(key: string): boolean {
	return typeof key === 'string' && key.startsWith(constant.ATTACHMENT_PREFIX);
}

function isBackupKey(key: string): boolean {
	return typeof key === 'string' && key.startsWith(constant.BACKUP_PREFIX);
}

// 需要加密的对象：附件与备份。备份里含 KV 中的钥匙本身，必须加密，不受附件加密开关影响
function isEncryptedKey(key: string): boolean {
	return isAttachmentKey(key) || isBackupKey(key);
}

function startsWith(bytes: Uint8Array, prefix: Uint8Array): boolean {
	if (bytes.length < prefix.length) {
		return false;
	}
	for (let i = 0; i < prefix.length; i++) {
		if (bytes[i] !== prefix[i]) {
			return false;
		}
	}
	return true;
}

function isEncrypted(bytes: Uint8Array): boolean {
	return startsWith(bytes, MAGIC_V1_BYTES) || startsWith(bytes, MAGIC_V2_BYTES);
}

// 单个附件大小上限 100MB：Worker 内存只有 128MB，AES-GCM 加解密必须全量进内存，
// 超大附件会在加密/解密时 OOM。上传时前后端都拦（写信窗口选文件时 + att-service），
// 下载时加密对象超限直接拒绝（明文对象走流式短路不占内存，不受此限）。
// 加密后对象比原文大 28 字节（魔术头 4 + 钥匙标记 8 + IV 12 + GCM tag 16），
// 下载校验放宽 1MB，避免 100MB 整的文件加密后刚好超限下不回来。
const MAX_ATT_BYTES = 100 * 1024 * 1024;
const MAX_ENCRYPTED_BYTES = MAX_ATT_BYTES + 1024 * 1024;

// 只读 Response 前 4 字节判断是否加密：true=加密，false=明文，null=读不到（走全量兜底）。
// 读的是 clone 的流，原 Response 的 body 不动，明文时可直接原样返回、不进内存。
async function peekEncrypted(content: Response): Promise<boolean | null> {
	try {
		const reader = content.clone().body!.getReader();
		const bytes: number[] = [];
		while (bytes.length < MAGIC_V2_BYTES.length) {
			const { done, value } = await reader.read();
			if (done) break;
			for (let i = 0; i < value.length && bytes.length < MAGIC_V2_BYTES.length; i++) bytes.push(value[i]);
		}
		// 发取消信号让底层源停止拉数据，但不 await：某些环境下 cancel 的 promise
		// 可能不 resolve，await 会拖住解密（Node 实测会挂住）
		reader.cancel().catch(() => {});
		if (bytes.length < MAGIC_V2_BYTES.length) return false;
		return isEncrypted(new Uint8Array(bytes));
	} catch (e) {
		return null;
	}
}

interface CipherHeader {
	version: 1 | 2;
	keyId: Uint8Array | null;
	iv: Uint8Array;
	cipher: Uint8Array;
}

// 解析密文头：v2 带钥匙标记，v1 不带；明文返回 null
function parseHeader(bytes: Uint8Array): CipherHeader | null {
	if (startsWith(bytes, MAGIC_V2_BYTES)) {
		return {
			version: 2,
			keyId: bytes.slice(MAGIC_V2_BYTES.length, MAGIC_V2_BYTES.length + KEY_ID_LEN),
			iv: bytes.slice(MAGIC_V2_BYTES.length + KEY_ID_LEN, MAGIC_V2_BYTES.length + KEY_ID_LEN + IV_LEN),
			cipher: bytes.slice(MAGIC_V2_BYTES.length + KEY_ID_LEN + IV_LEN)
		};
	}
	if (startsWith(bytes, MAGIC_V1_BYTES)) {
		return {
			version: 1,
			keyId: null,
			iv: bytes.slice(MAGIC_V1_BYTES.length, MAGIC_V1_BYTES.length + IV_LEN),
			cipher: bytes.slice(MAGIC_V1_BYTES.length + IV_LEN)
		};
	}
	return null;
}

async function toUint8Array(content: string | ArrayBuffer | Uint8Array | Response): Promise<Uint8Array> {
	if (content instanceof Uint8Array) {
		return content;
	}
	if (content instanceof ArrayBuffer) {
		return new Uint8Array(content);
	}
	// Response 不是合法的 BodyInit，不能 new Response(resp)，会变成 '[object Response]' 字符串
	if (content instanceof Response) {
		return new Uint8Array(await content.arrayBuffer());
	}
	// ReadableStream / Blob 等可作为 Response body 的类型
	return new Uint8Array(await new Response(content as BodyInit).arrayBuffer());
}

async function encryptBytes(cryptoKey: CryptoKey, keyId: Uint8Array, plain: Uint8Array): Promise<Uint8Array> {
	const iv = crypto.getRandomValues(new Uint8Array(IV_LEN));
	const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, plain);
	const out = new Uint8Array(MAGIC_V2_BYTES.length + KEY_ID_LEN + IV_LEN + cipher.byteLength);
	out.set(MAGIC_V2_BYTES, 0);
	out.set(keyId, MAGIC_V2_BYTES.length);
	out.set(iv, MAGIC_V2_BYTES.length + KEY_ID_LEN);
	out.set(new Uint8Array(cipher), MAGIC_V2_BYTES.length + KEY_ID_LEN + IV_LEN);
	return out;
}

async function decryptBytes(cryptoKey: CryptoKey, header: CipherHeader): Promise<Uint8Array> {
	const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: header.iv }, cryptoKey, header.cipher);
	return new Uint8Array(plain);
}

const attCrypto = {

	isAttachmentKey,

	isEncrypted,

	// 单个附件大小上限（字节），供上传校验共用
	MAX_ATT_BYTES,

	getCurrentKeyB64,

	readCurrentKeyB64,

	getHistory,

	setHistory,

	ensureKeyRecorded,

	importKeyFromB64,

	fingerprint,

	keyIdBytes,

	isEncryptionEnabled,

	// 当前钥匙指纹（无钥匙时返回 null，不触发生成）
	async getCurrentFingerprint(): Promise<string | null> {
		const b64 = await readCurrentKeyB64();
		if (!b64) {
			return null;
		}
		return fingerprint(b64);
	},

	// 重新生成钥匙：生成一把新的当当前钥匙，旧钥匙留在历史里，旧附件不受影响。
	// 顺序是先记历史、再切当前钥匙，两步任一写失败都直接抛错、中断轮换：
	// 历史写失败时当前钥匙还是旧的；当前钥匙写失败时新钥匙只在历史里躺着、无人使用。
	// 历史里同时补上旧的当前钥匙，防止历史读失败导致旧钥匙丢失。
	async rotateKey(): Promise<string> {
		const generated = generateKeyB64();
		const prev = await readCurrentKeyB64();
		const history = await getHistory();
		if (prev && !history.includes(prev)) history.push(prev);
		if (!history.includes(generated)) history.unshift(generated);
		await setHistory(history);
		await setCurrentKey(generated);
		return generated;
	},

	// 加密：非附件/备份 key、未配密钥时原样返回；附件受附件加密开关控制，备份始终加密
	async encrypt(key: string, content: string | ArrayBuffer | Uint8Array): Promise<string | ArrayBuffer | Uint8Array> {
		if (!isEncryptedKey(key)) {
			return content;
		}
		if (!isBackupKey(key) && !await isEncryptionEnabled()) {
			return content;
		}
		const b64 = await getCurrentKeyB64();
		if (!b64) {
			return content;
		}
		const cryptoKey = await importKeyFromB64(b64);
		const keyId = await keyIdBytes(b64);
		const plain = await toUint8Array(content);
		return encryptBytes(cryptoKey, keyId, plain);
	},

	// 解密：非附件/备份 key 或无魔术头的明文对象原样返回；CMA2 按标记直找对应钥匙，
	// 找不到标记时回退到逐个试；CMA1 无标记，直接按历史从新到旧逐个试。
	// 返回值：解密后的 Uint8Array，或流式短路时原样返回的 Response（调用方须处理两种类型）。
	// 流式短路：Response 输入时，非附件/备份 key 直接返回原 Response 不缓冲；附件/备份 key
	// 先只读前 4 字节，明文同样原样返回；加密对象先看 Content-Length，超 100MB 直接拒绝
	// （AES-GCM 解密必须全量进内存，超大文件会把 Worker 的 128MB 内存撑爆）。
	async decrypt(key: string, content: Response | string | ArrayBuffer | Uint8Array): Promise<Response | Uint8Array> {
		if (content instanceof Response) {
			if (!isEncryptedKey(key)) {
				return content;
			}
			const encrypted = await peekEncrypted(content);
			if (encrypted === false) {
				return content;
			}
			if (encrypted === true) {
				const len = Number(content.headers.get('Content-Length'));
				if (Number.isFinite(len) && len > MAX_ENCRYPTED_BYTES) {
					throw new Error('Attachment is too large to decrypt (over 100MB)');
				}
			}
		}
		const bytes = await toUint8Array(content);
		if (!isEncryptedKey(key)) {
			return bytes;
		}
		const header = parseHeader(bytes);
		if (!header) {
			return bytes;
		}
		const b64 = await readCurrentKeyB64();
		const history = await ensureKeyRecorded(b64);
		const candidates = [...new Set([b64, ...history].filter((x): x is string => Boolean(x)))];
		if (candidates.length === 0) {
			throw new Error('Attachment is encrypted but no attachment key is configured');
		}
		// v2 先按标记直找对应钥匙
		if (header.version === 2 && header.keyId) {
			for (const cand of candidates) {
				if (bytesEqual(await keyIdBytes(cand), header.keyId)) {
					try {
						return await decryptBytes(await importKeyFromB64(cand), header);
					} catch (e) {
						// 标记对上但解不开（对象损坏），继续逐个试
						break;
					}
				}
			}
		}
		let lastErr: unknown = null;
		for (const cand of candidates) {
			try {
				return await decryptBytes(await importKeyFromB64(cand), header);
			} catch (e) {
				lastErr = e;
			}
		}
		throw new Error('Failed to decrypt attachment with any known key: ' + ((lastErr as Error | null)?.message || lastErr));
	}

};

export default attCrypto;
