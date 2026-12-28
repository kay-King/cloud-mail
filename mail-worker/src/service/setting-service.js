import KvConst from '../const/kv-const';
import setting from '../entity/setting';
import orm from '../entity/orm';
import {verifyRecordType} from '../const/entity-const';
import fileUtils from '../utils/file-utils';
import r2Service from './r2-service';
import constant from '../const/constant';
import BizError from '../error/biz-error';
import {t} from '../i18n/i18n'
import verifyRecordService from './verify-record-service';
import userContext from '../security/user-context';
import domainUtils from '../utils/domain-uitls';
import userService from './user-service';
import { dbInit } from '../init/init';

// 打包成 JSON 存的设置列（refresh 时逐个解析；新增打包组时这里、get() 的脱敏清单、
// set() 的 delete 清单三处都要同步——见 mail-worker/scripts/check-setting-groups.mjs）
const JSON_COLUMNS = [
	'resendTokens', 'sendkitTokens', 'brevoTokens', 'mailjetConfig', 'notifyFlags',
	'globalForward', 'backupConfig', 'attStorage', 'oauthConfig', 'noticeConfig',
	'tgConfig', 'verifyConfig', 'webhookConfig', 'blacklistConfig', 'autoCleanConfig',
	'aiCodeConfig', 'emailPrefixConfig', 'loginVerifyConfig', 'sendProviderConfig'
];

// 解析打包的 JSON 设置列：空值按 {} 处理；损坏的 JSON 记日志后按 {} 处理，
// 不让某一列损坏拖垮整个 refresh（refresh 失败会导致设置缓存写不进 KV）
function safeJsonParse(value, column) {
	if (!value) return {};
	try {
		return JSON.parse(value);
	} catch (e) {
		console.error(`[setting] 打包列 ${column} 的 JSON 已损坏，按空对象处理:`, e.message);
		return {};
	}
}

const settingService = {

	async refresh(c) {
		const [settingRow, cached] = await Promise.all([
			orm(c).select().from(setting).get(),
			c.env.kv.get(KvConst.SETTING, { type: 'json' })
		]);
		for (const col of JSON_COLUMNS) {
			settingRow[col] = safeJsonParse(settingRow[col], col);
		}
		settingRow.r2Domain = '';
		settingRow.version = constant.SETTING_VERSION;
		settingRow.admin = cached?.admin;
		await this.syncAdmin(c, settingRow);
		await c.env.kv.put(KvConst.SETTING, JSON.stringify(settingRow));
		return this.load(c, settingRow);
	},

	// 通知开关读值（notify_flags 打包后）：新格式是 setting.notifyFlags 对象里的字段；
	// 旧缓存里是平铺字段，两者都兜底；都没有时按默认开。notifyStatus：0=开、1=关；其余三项：1=开、0=关。
	notifyFlag(setting, key) {
		const flags = setting?.notifyFlags;
		if (flags && typeof flags === 'object' && flags[key] !== undefined && flags[key] !== null) {
			return flags[key];
		}
		if (setting && setting[key] !== undefined && setting[key] !== null) {
			return setting[key];
		}
		return key === 'notifyStatus' ? 0 : 1;
	},

	// 全局转发配置读值（global_forward 打包后）：新格式是 setting.globalForward 对象里的字段；
	// 旧缓存里是平铺字段，两边都兜底；都没有时按默认（关闭、规则全部）。forwardStatus：0=开、1=关；ruleType：0=全部、1=按规则。
	// ruleMatch：规则名单的匹配方式，mailbox=按收件邮箱地址（默认），user=按收件邮箱所属用户的登录邮箱。
	globalForward(setting) {
		const g = setting?.globalForward;
		const pick = (key, def) => {
			if (g && typeof g === 'object' && g[key] !== undefined && g[key] !== null) return g[key];
			if (setting && setting[key] !== undefined && setting[key] !== null) return setting[key];
			return def;
		};
		return {
			forwardEmail: pick('forwardEmail', ''),
			forwardStatus: pick('forwardStatus', 1),
			ruleEmail: pick('ruleEmail', ''),
			ruleType: pick('ruleType', 0),
			ruleMatch: pick('ruleMatch', 'mailbox')
		};
	},

	// 备份配置读值（backup_config 打包后）：新格式是 setting.backupConfig 对象里的字段；
	// 旧缓存里是平铺字段，两边都兜底；都没有时按默认。
	backupConfig(setting) {
		const b = setting?.backupConfig;
		const pick = (key, def) => {
			if (b && typeof b === 'object' && b[key] !== undefined && b[key] !== null) return b[key];
			if (setting && setting[key] !== undefined && setting[key] !== null) return setting[key];
			return def;
		};
		return {
			autoBackup: pick('autoBackup', 1),
			backupType: pick('backupType', 's3'),
			backupBucket: pick('backupBucket', ''),
			backupRegion: pick('backupRegion', ''),
			backupEndpoint: pick('backupEndpoint', ''),
			backupS3AccessKey: pick('backupS3AccessKey', ''),
			backupS3SecretKey: pick('backupS3SecretKey', ''),
			backupForcePathStyle: pick('backupForcePathStyle', 1),
			backupR2AccountId: pick('backupR2AccountId', ''),
			backupR2Bucket: pick('backupR2Bucket', ''),
			backupR2AccessKey: pick('backupR2AccessKey', ''),
			backupR2SecretKey: pick('backupR2SecretKey', ''),
			backupWebdavUrl: pick('backupWebdavUrl', ''),
			backupWebdavUsername: pick('backupWebdavUsername', ''),
			backupWebdavPassword: pick('backupWebdavPassword', '')
		};
	},

	// 附件存储配置读值（att_storage 打包后）：新格式是 setting.attStorage 对象里的字段；
	// 旧缓存里是平铺字段，两边都兜底；都没有时按默认。
	attStorage(setting) {
		const a = setting?.attStorage;
		const pick = (key, def) => {
			if (a && typeof a === 'object' && a[key] !== undefined && a[key] !== null) return a[key];
			if (setting && setting[key] !== undefined && setting[key] !== null) return setting[key];
			return def;
		};
		return {
			bucket: pick('bucket', ''),
			region: pick('region', ''),
			endpoint: pick('endpoint', ''),
			s3AccessKey: pick('s3AccessKey', ''),
			s3SecretKey: pick('s3SecretKey', ''),
			forcePathStyle: pick('forcePathStyle', 1),
			attStorageType: pick('attStorageType', 's3'),
			r2AccountId: pick('r2AccountId', ''),
			r2Bucket: pick('r2Bucket', ''),
			r2AccessKey: pick('r2AccessKey', ''),
			r2SecretKey: pick('r2SecretKey', ''),
			webdavUrl: pick('webdavUrl', ''),
			webdavUsername: pick('webdavUsername', ''),
			webdavPassword: pick('webdavPassword', '')
		};
	},

	// 第三方登录配置读值（oauth_config 打包后）：新格式是 setting.oauthConfig 对象里的字段；
	// 旧缓存里是平铺字段，两边都兜底；都没有时按默认（开关默认 1=关）。
	oauthConfig(setting) {
		const o = setting?.oauthConfig;
		const pick = (key, def) => {
			if (o && typeof o === 'object' && o[key] !== undefined && o[key] !== null) return o[key];
			if (setting && setting[key] !== undefined && setting[key] !== null) return setting[key];
			return def;
		};
		return {
			linuxdoClientId: pick('linuxdoClientId', ''),
			linuxdoClientSecret: pick('linuxdoClientSecret', ''),
			linuxdoSwitch: pick('linuxdoSwitch', 1),
			githubClientId: pick('githubClientId', ''),
			githubClientSecret: pick('githubClientSecret', ''),
			githubSwitch: pick('githubSwitch', 1),
			googleClientId: pick('googleClientId', ''),
			googleClientSecret: pick('googleClientSecret', ''),
			googleSwitch: pick('googleSwitch', 1)
		};
	},

	// 系统公告配置读值（notice_config 打包后）：新格式是 setting.noticeConfig 对象里的字段；
	// 旧缓存里是平铺字段，两边都兜底；都没有时按默认（notice 0=开，noticeWidth 400）。
	noticeConfig(setting) {
		const n = setting?.noticeConfig;
		const pick = (key, def) => {
			if (n && typeof n === 'object' && n[key] !== undefined && n[key] !== null) return n[key];
			if (setting && setting[key] !== undefined && setting[key] !== null) return setting[key];
			return def;
		};
		return {
			noticeTitle: pick('noticeTitle', ''),
			noticeContent: pick('noticeContent', ''),
			noticeType: pick('noticeType', ''),
			noticeDuration: pick('noticeDuration', 0),
			noticePosition: pick('noticePosition', ''),
			noticeOffset: pick('noticeOffset', 0),
			noticeWidth: pick('noticeWidth', 400),
			notice: pick('notice', 0)
		};
	},

	// TG 机器人配置读值（tg_config 打包后）：新格式是 setting.tgConfig 对象里的字段；
	// 旧缓存里是平铺字段，两边都兜底；都没有时按默认（开关默认 1=关，消息格式按原项目默认）。
	tgConfig(setting) {
		const t = setting?.tgConfig;
		const pick = (key, def) => {
			if (t && typeof t === 'object' && t[key] !== undefined && t[key] !== null) return t[key];
			if (setting && setting[key] !== undefined && setting[key] !== null) return setting[key];
			return def;
		};
		return {
			tgBotToken: pick('tgBotToken', ''),
			tgChatId: pick('tgChatId', ''),
			tgBotStatus: pick('tgBotStatus', 1),
			customDomain: pick('customDomain', ''),
			tgMsgFrom: pick('tgMsgFrom', 'only-name'),
			tgMsgTo: pick('tgMsgTo', 'show'),
			tgMsgText: pick('tgMsgText', 'hide')
		};
	},

	// 验证配置读值（verify_config 打包后）：新格式是 setting.verifyConfig 对象里的字段；
	// 旧缓存里是平铺字段，两边都兜底；都没有时按默认（开关默认 1=关，次数默认 1）。
	verifyConfig(setting) {
		const v = setting?.verifyConfig;
		const pick = (key, def) => {
			if (v && typeof v === 'object' && v[key] !== undefined && v[key] !== null) return v[key];
			if (setting && setting[key] !== undefined && setting[key] !== null) return setting[key];
			return def;
		};
		return {
			addEmailVerify: pick('addEmailVerify', 1),
			registerVerify: pick('registerVerify', 1),
			regVerifyCount: pick('regVerifyCount', 1),
			addVerifyCount: pick('addVerifyCount', 1)
		};
	},

	// Webhook 配置读值（webhook_config 打包后）：新格式是 setting.webhookConfig 对象里的字段；
	// 旧缓存里是平铺字段，两边都兜底；都没有时按默认（开关默认 1=关，重试默认 0）。
	webhookConfig(setting) {
		const w = setting?.webhookConfig;
		const pick = (key, def) => {
			if (w && typeof w === 'object' && w[key] !== undefined && w[key] !== null) return w[key];
			if (setting && setting[key] !== undefined && setting[key] !== null) return setting[key];
			return def;
		};
		return {
			webhookUrl: pick('webhookUrl', ''),
			webhookStatus: pick('webhookStatus', 1),
			webhookRetry: pick('webhookRetry', 0),
			webhookSecret: pick('webhookSecret', '')
		};
	},

	// 黑名单配置读值（blacklist_config 打包后）：新格式是 setting.blacklistConfig 对象里的字段；
	// 旧缓存里是平铺字段，两边都兜底；都没有时按默认（3 项都为空字符串）。
	blacklistConfig(setting) {
		const b = setting?.blacklistConfig;
		const pick = (key, def) => {
			if (b && typeof b === 'object' && b[key] !== undefined && b[key] !== null) return b[key];
			if (setting && setting[key] !== undefined && setting[key] !== null) return setting[key];
			return def;
		};
		return {
			blackSubject: pick('blackSubject', ''),
			blackContent: pick('blackContent', ''),
			blackFrom: pick('blackFrom', '')
		};
	},

	// 自动清理配置读值（auto_clean_config 打包后）：新格式是 setting.autoCleanConfig 对象里的字段；
	// 旧缓存里是平铺字段，两边都兜底；都没有时按默认（天数默认 0=不清理，排除列表默认空）。
	autoCleanConfig(setting) {
		const a = setting?.autoCleanConfig;
		const pick = (key, def) => {
			if (a && typeof a === 'object' && a[key] !== undefined && a[key] !== null) return a[key];
			if (setting && setting[key] !== undefined && setting[key] !== null) return setting[key];
			return def;
		};
		return {
			autoCleanDays: pick('autoCleanDays', 0),
			autoCleanExclude: pick('autoCleanExclude', ''),
			auditCleanDays: pick('auditCleanDays', 0),
			// 回收站保留天数（上游 d2c2913）：setting 表已满 100 列，不加平铺列，
			// 打包进 autoCleanConfig；没设过时默认 30 天，设 0 关闭
			trashCleanDays: pick('trashCleanDays', 30)
		};
	},

	// AI 验证码配置读值（ai_code_config 打包后）：新格式是 setting.aiCodeConfig 对象里的字段；
	// 旧缓存里是平铺字段，两边都兜底；都没有时按默认（开关默认 1=关，过滤列表默认空）。
	aiCodeConfig(setting) {
		const a = setting?.aiCodeConfig;
		const pick = (key, def) => {
			if (a && typeof a === 'object' && a[key] !== undefined && a[key] !== null) return a[key];
			if (setting && setting[key] !== undefined && setting[key] !== null) return setting[key];
			return def;
		};
		return {
			aiCode: pick('aiCode', 1),
			aiCodeFilter: pick('aiCodeFilter', '')
		};
	},

	// 邮箱前缀配置读值（email_prefix_config 打包后）：新格式是 setting.emailPrefixConfig 对象里的字段；
	// 旧缓存里是平铺字段，两边都兜底；都没有时按默认（最短长度默认 0，过滤列表默认空字符串）。
	// 注意：query() 返回的 emailPrefixFilter 是数组（由字符串拆分而来），helper 这里返回原始字符串。
	emailPrefixConfig(setting) {
		const e = setting?.emailPrefixConfig;
		const pick = (key, def) => {
			if (e && typeof e === 'object' && e[key] !== undefined && e[key] !== null) return e[key];
			if (setting && setting[key] !== undefined && setting[key] !== null) return setting[key];
			return def;
		};
		const filterVal = pick('emailPrefixFilter', '');
		return {
			minEmailPrefix: pick('minEmailPrefix', 0),
			// query() 返回的平铺字段是数组（已拆分），这里统一拼回字符串
			emailPrefixFilter: Array.isArray(filterVal) ? filterVal.join(',') : filterVal
		};
	},

	// 登录验证码配置读值（login_verify_config，上游 f001fa5 新增，入库即打包成 JSON 列）：
	// 新格式是 setting.loginVerifyConfig 对象里的字段；旧缓存里是平铺字段，两边都兜底；
	// 都没有时按默认（开关默认 1=关，次数默认 1）。
	loginVerifyConfig(setting) {
		const l = setting?.loginVerifyConfig;
		const pick = (key, def) => {
			if (l && typeof l === 'object' && l[key] !== undefined && l[key] !== null) return l[key];
			if (setting && setting[key] !== undefined && setting[key] !== null) return setting[key];
			return def;
		};
		return {
			loginVerify: pick('loginVerify', 1),
			loginVerifyCount: pick('loginVerifyCount', 1)
		};
	},

	// Mailjet 配置读值（mailjet_config 打包后）：账号级一对密钥（各域名共用），不是按域名 token 表。
	mailjetConfig(setting) {
		// 多对密钥：pairs 按域名存（'*' 为全部域名共用的默认对）；旧版单对 apiKey/secretKey 自动迁成默认对
		const m = setting?.mailjetConfig;
		const pairs = {};
		if (m && typeof m === 'object') {
			if (m.pairs && typeof m.pairs === 'object') {
				for (const [d, v] of Object.entries(m.pairs)) {
					if (v && typeof v === 'object') pairs[d] = { apiKey: v.apiKey || '', secretKey: v.secretKey || '', accountEmail: v.accountEmail || '' };
				}
			}
			if (!Object.keys(pairs).length && (m.apiKey || m.secretKey)) {
				pairs['*'] = { apiKey: m.apiKey || '', secretKey: m.secretKey || '', accountEmail: m.accountEmail || '' };
			}
		}
		return { pairs };
	},

	// 按域名默认发信服务商配置读值（send_provider_config 打包后）：domainSendProvider 是 域名→服务商标识 的对象；
	// 旧缓存里是平铺字段，两边都兜底；都没有时按空对象（不指定，走现行顺序）。
	sendProviderConfig(setting) {
		const s = setting?.sendProviderConfig;
		const pick = (key, def) => {
			if (s && typeof s === 'object' && s[key] !== undefined && s[key] !== null) return s[key];
			if (setting && setting[key] !== undefined && setting[key] !== null) return setting[key];
			return def;
		};
		const map = pick('domainSendProvider', {});
		return { domainSendProvider: (map && typeof map === 'object' && !Array.isArray(map)) ? map : {} };
	},

	async query(c) {

		const current = c.get?.('setting');
		if (current?.version === constant.SETTING_VERSION && this.adminCacheMatches(c.env, current)) {
			return current;
		}

		const setting = await c.env.kv.get(KvConst.SETTING, { type: 'json' });

		if (setting?.version !== constant.SETTING_VERSION) {
			await dbInit.init(c);
			return this.refresh(c);
		}

		if (await this.syncAdmin(c, setting)) {
			await c.env.kv.put(KvConst.SETTING, JSON.stringify(setting));
		}

		return this.load(c, setting);
	},

	async syncAdmin(c, setting) {
		if (this.adminCacheMatches(c.env, setting)) return false;
		setting.admin = c.env.admin && c.env.password ? await userService.initAdmin(c) : undefined;
		return true;
	},

	adminCacheMatches(env, cached) {
		if (cached?.admin) return cached.admin === env.admin;
		return !env.admin || !env.password;
	},

	load(c, setting) {
		let domainList = c.env.domain;

		if (typeof domainList === 'string') {
			try {
				domainList = JSON.parse(domainList)
			} catch (error) {
				throw new BizError(t('notJsonDomain'));
			}
		}

		if (!c.env.domain) {
			throw new BizError(t('noDomainVariable'));
		}

		domainList = domainList.map(item => '@' + item);
		setting.domainList = domainList;

		let projectLink = c.env.project_link;
		if (typeof projectLink === 'string' && projectLink === 'false') {
			projectLink = false
		} else if (projectLink === false) {
			projectLink = false
		} else {
			projectLink = true
		}

		setting.projectLink = projectLink;

		// 实时推送后 autoRefresh 只有两档：1 关闭，2 开启（旧值 0/3/5…一律按开启算）
		setting.autoRefresh = Number(setting.autoRefresh) === 1 ? 1 : 2;

		// query() 返回的 emailPrefixFilter 是数组（供 account/login-service 的 .some() 与前端标签输入用）；
		// 打包后字符串在 emailPrefixConfig 对象里，旧缓存是平铺字段，两边都兜底，仍拼成数组返回
		const filterStr = setting.emailPrefixConfig?.emailPrefixFilter ?? setting.emailPrefixFilter ?? '';
		setting.emailPrefixFilter = String(filterStr).split(",").filter(Boolean);

		c.set?.('setting', setting);
		return setting;
	},

	async get(c) {

		const [settingRow, recordList] = await Promise.all([
			await this.query(c),
			verifyRecordService.selectListByIP(c)
		]);

		settingRow.secretKey = settingRow.secretKey ? `${settingRow.secretKey.slice(0, 6)}******` : null;

		Object.keys(settingRow.resendTokens).forEach(key => {
			settingRow.resendTokens[key] = `${settingRow.resendTokens[key].slice(0, 12)}******`;
		});

		Object.keys(settingRow.sendkitTokens || {}).forEach(key => {
			settingRow.sendkitTokens[key] = `${settingRow.sendkitTokens[key].slice(0, 12)}******`;
		});

		Object.keys(settingRow.brevoTokens || {}).forEach(key => {
			settingRow.brevoTokens[key] = `${settingRow.brevoTokens[key].slice(0, 12)}******`;
		});

		// Mailjet 密钥脱敏：多对密钥在 mailjetConfig.pairs 里（旧版单对先归一成默认对再脱敏）
		const _mj = settingService.mailjetConfig(settingRow);
		for (const v of Object.values(_mj.pairs)) {
			for (const k of ['apiKey', 'secretKey']) {
				if (v[k]) v[k] = `${String(v[k]).slice(0, 12)}******`;
			}
		}
		settingRow.mailjetConfig = _mj;

		// 附件密钥脱敏：新格式在 attStorage 对象里，旧缓存是平铺字段，两边都脱敏
		const _as = settingRow.attStorage || {};
		for (const k of ['s3AccessKey', 's3SecretKey', 'r2AccessKey', 'r2SecretKey', 'webdavUsername', 'webdavPassword']) {
			if (_as[k]) _as[k] = `${String(_as[k]).slice(0, 12)}******`;
			if (settingRow[k]) settingRow[k] = `${String(settingRow[k]).slice(0, 12)}******`;
		}
		// 备份密钥脱敏：新格式在 backupConfig 对象里，旧缓存是平铺字段，两边都脱敏
		const _bc = settingRow.backupConfig || {};
		for (const k of ['backupR2AccessKey', 'backupR2SecretKey', 'backupWebdavUsername', 'backupWebdavPassword', 'backupS3AccessKey', 'backupS3SecretKey']) {
			if (_bc[k]) _bc[k] = `${String(_bc[k]).slice(0, 12)}******`;
			if (settingRow[k]) settingRow[k] = `${String(settingRow[k]).slice(0, 12)}******`;
		}
		// TG 机器人 Token 脱敏：新格式在 tgConfig 对象里，旧缓存是平铺字段，两边都脱敏
		if (settingRow.tgConfig?.tgBotToken) settingRow.tgConfig.tgBotToken = `${String(settingRow.tgConfig.tgBotToken).slice(0, 20)}******`;
		if (settingRow.tgBotToken) settingRow.tgBotToken = `${String(settingRow.tgBotToken).slice(0, 20)}******`;
		settingRow.hasR2 = !!c.env.r2
		settingRow.hasCfEmail = !!c.env.email

		let regVerifyOpen = false
		let addVerifyOpen = false
		let loginVerifyOpen = false

		recordList.forEach(row => {
			if (row.type === verifyRecordType.REG) {
				regVerifyOpen = row.count >= this.verifyConfig(settingRow).regVerifyCount
			}
			if (row.type === verifyRecordType.ADD) {
				addVerifyOpen = row.count >= this.verifyConfig(settingRow).addVerifyCount
			}
			if (row.type === verifyRecordType.LOGIN) {
				loginVerifyOpen = row.count >= this.loginVerifyConfig(settingRow).loginVerifyCount
			}
		})

		settingRow.regVerifyOpen = regVerifyOpen
		settingRow.addVerifyOpen = addVerifyOpen
		settingRow.loginVerifyOpen = loginVerifyOpen

		settingRow.storageType = await r2Service.storageType(c);

		return settingRow;
	},

	async set(c, params) {
		const trashCleanDays = params.autoCleanConfig?.trashCleanDays;
		if (trashCleanDays !== undefined && (!Number.isSafeInteger(trashCleanDays) || trashCleanDays < 0 || trashCleanDays > 3650)) {
			throw new BizError(t('invalidTrashCleanDays'));
		}
		const settingData = await this.query(c);
		let resendTokens = { ...settingData.resendTokens, ...params.resendTokens };
		Object.keys(resendTokens).forEach(domain => {
			if (!resendTokens[domain]) delete resendTokens[domain];
		});
		let sendkitTokens = { ...(settingData.sendkitTokens || {}), ...params.sendkitTokens };
		Object.keys(sendkitTokens).forEach(domain => {
			if (!sendkitTokens[domain]) delete sendkitTokens[domain];
		});
		let brevoTokens = { ...(settingData.brevoTokens || {}), ...params.brevoTokens };
		Object.keys(brevoTokens).forEach(domain => {
			if (!brevoTokens[domain]) delete brevoTokens[domain];
		});

		// emailPrefixFilter 进了 emailPrefixConfig 对象，数组转字符串的处理随之挪到对象里的字段上
		if (Array.isArray(params.emailPrefixConfig?.emailPrefixFilter)) {
			params.emailPrefixConfig.emailPrefixFilter = params.emailPrefixConfig.emailPrefixFilter + '';
		}

		// aiCodeFilter 进了 aiCodeConfig 对象，数组转字符串的处理随之挪到对象里的字段上
		if (Array.isArray(params.aiCodeConfig?.aiCodeFilter)) {
			params.aiCodeConfig.aiCodeFilter = params.aiCodeConfig.aiCodeFilter + '';
		}

		// Webhook 地址进了 webhookConfig 对象，域名规范化随之挪到对象里的字段上
		if (params.webhookConfig?.webhookUrl !== undefined) {
			params.webhookConfig.webhookUrl = domainUtils.toOssDomain(params.webhookConfig.webhookUrl) || '';
		}

		// 实时推送后 autoRefresh 只有两档：1 关闭，其余一律按 2 开启存
		if (params.autoRefresh !== undefined) {
			params.autoRefresh = Number(params.autoRefresh) === 1 ? 1 : 2;
		}

		let notifyFlags = { ...(settingData.notifyFlags || {}) };
		if (params.notifyFlags && typeof params.notifyFlags === 'object') {
			notifyFlags = { ...notifyFlags, ...params.notifyFlags };
		}
		let globalForward = { ...(settingData.globalForward || {}) };
		if (params.globalForward && typeof params.globalForward === 'object') {
			globalForward = { ...globalForward, ...params.globalForward };
		}
		let backupConfig = { ...(settingData.backupConfig || {}) };
		if (params.backupConfig && typeof params.backupConfig === 'object') {
			for (const [k, v] of Object.entries(params.backupConfig)) {
				// 带 ****** 的是前端回显的脱敏值，不是真实密钥，跳过不覆盖
				if (typeof v === 'string' && v.includes('******')) continue;
				// 空串不覆盖已有配置：表单没回填就保存会把已配好的存储清空
				// （2026-12-11 前后 attStorage 就这样被清掉，旧附件全部打不开）
				if (v === '' && backupConfig[k]) continue;
				backupConfig[k] = v;
			}
		}
		let attStorage = { ...(settingData.attStorage || {}) };
		if (params.attStorage && typeof params.attStorage === 'object') {
			for (const [k, v] of Object.entries(params.attStorage)) {
				// 带 ****** 的是前端回显的脱敏值，不是真实密钥，跳过不覆盖
				if (typeof v === 'string' && v.includes('******')) continue;
				// 空串不覆盖已有配置：表单没回填就保存会把已配好的存储清空
				// （2026-12-11 前后 attStorage 就这样被清掉，旧附件全部打不开；
				// 真要换存储改 attStorageType 即可，不需要清空字段）
				if (v === '' && attStorage[k]) continue;
				attStorage[k] = v;
			}
		}
		let oauthConfig = { ...(settingData.oauthConfig || {}) };
		if (params.oauthConfig && typeof params.oauthConfig === 'object') {
			for (const [k, v] of Object.entries(params.oauthConfig)) {
				// 带 ****** 的是前端回显的脱敏值，不是真实密钥，跳过不覆盖
				if (typeof v === 'string' && v.includes('******')) continue;
				oauthConfig[k] = v;
			}
		}
		let noticeConfig = { ...(settingData.noticeConfig || {}) };
		if (params.noticeConfig && typeof params.noticeConfig === 'object') {
			for (const [k, v] of Object.entries(params.noticeConfig)) {
				// 带 ****** 的是前端回显的脱敏值，不是真实密钥，跳过不覆盖
				if (typeof v === 'string' && v.includes('******')) continue;
				noticeConfig[k] = v;
			}
		}
		let tgConfig = { ...(settingData.tgConfig || {}) };
		if (params.tgConfig && typeof params.tgConfig === 'object') {
			for (const [k, v] of Object.entries(params.tgConfig)) {
				// 带 ****** 的是前端回显的脱敏值，不是真实密钥，跳过不覆盖
				if (typeof v === 'string' && v.includes('******')) continue;
				tgConfig[k] = v;
			}
		}
		let verifyConfig = { ...(settingData.verifyConfig || {}) };
		if (params.verifyConfig && typeof params.verifyConfig === 'object') {
			for (const [k, v] of Object.entries(params.verifyConfig)) {
				// 带 ****** 的是前端回显的脱敏值，不是真实密钥，跳过不覆盖
				if (typeof v === 'string' && v.includes('******')) continue;
				verifyConfig[k] = v;
			}
		}
		let webhookConfig = { ...(settingData.webhookConfig || {}) };
		if (params.webhookConfig && typeof params.webhookConfig === 'object') {
			for (const [k, v] of Object.entries(params.webhookConfig)) {
				// 带 ****** 的是前端回显的脱敏值，不是真实密钥，跳过不覆盖
				if (typeof v === 'string' && v.includes('******')) continue;
				webhookConfig[k] = v;
			}
		}
		let blacklistConfig = { ...(settingData.blacklistConfig || {}) };
		if (params.blacklistConfig && typeof params.blacklistConfig === 'object') {
			for (const [k, v] of Object.entries(params.blacklistConfig)) {
				// 带 ****** 的是前端回显的脱敏值，不是真实密钥，跳过不覆盖
				if (typeof v === 'string' && v.includes('******')) continue;
				blacklistConfig[k] = v;
			}
		}
		let autoCleanConfig = { ...(settingData.autoCleanConfig || {}) };
		if (params.autoCleanConfig && typeof params.autoCleanConfig === 'object') {
			for (const [k, v] of Object.entries(params.autoCleanConfig)) {
				// 带 ****** 的是前端回显的脱敏值，不是真实密钥，跳过不覆盖
				if (typeof v === 'string' && v.includes('******')) continue;
				autoCleanConfig[k] = v;
			}
		}
		let aiCodeConfig = { ...(settingData.aiCodeConfig || {}) };
		if (params.aiCodeConfig && typeof params.aiCodeConfig === 'object') {
			for (const [k, v] of Object.entries(params.aiCodeConfig)) {
				// 带 ****** 的是前端回显的脱敏值，不是真实密钥，跳过不覆盖
				if (typeof v === 'string' && v.includes('******')) continue;
				aiCodeConfig[k] = v;
			}
		}
		let emailPrefixConfig = { ...(settingData.emailPrefixConfig || {}) };
		if (params.emailPrefixConfig && typeof params.emailPrefixConfig === 'object') {
			for (const [k, v] of Object.entries(params.emailPrefixConfig)) {
				// 带 ****** 的是前端回显的脱敏值，不是真实密钥，跳过不覆盖
				if (typeof v === 'string' && v.includes('******')) continue;
				emailPrefixConfig[k] = v;
			}
		}
		let loginVerifyConfig = { ...(settingData.loginVerifyConfig || {}) };
		if (params.loginVerifyConfig && typeof params.loginVerifyConfig === 'object') {
			for (const [k, v] of Object.entries(params.loginVerifyConfig)) {
				// 带 ****** 的是前端回显的脱敏值，不是真实密钥，跳过不覆盖
				if (typeof v === 'string' && v.includes('******')) continue;
				loginVerifyConfig[k] = v;
			}
		}
		// 上游校验：登录验证次数必须是 ≥1 的整数，否则按 1 算
		if (loginVerifyConfig.loginVerifyCount !== undefined && (!Number.isSafeInteger(loginVerifyConfig.loginVerifyCount) || loginVerifyConfig.loginVerifyCount < 1)) {
			loginVerifyConfig.loginVerifyCount = 1;
		}
		let mailjetConfig = { ...(settingData.mailjetConfig || {}) };
		if (params.mailjetConfig && typeof params.mailjetConfig === 'object') {
			for (const [k, v] of Object.entries(params.mailjetConfig)) {
				// 带 ****** 的是前端回显的脱敏值，不是真实密钥，跳过不覆盖
				if (typeof v === 'string' && v.includes('******')) continue;
				mailjetConfig[k] = v;
			}
			// 多对密钥 pairs 嵌套合并：每对的脱敏字段跳过（保留已存真实值），其余字段覆盖；清空一对的密钥等于删掉这对
			if (params.mailjetConfig.pairs && typeof params.mailjetConfig.pairs === 'object') {
				const oldPairs = settingService.mailjetConfig(settingData).pairs;
				const newPairs = {};
				for (const [d, v] of Object.entries(params.mailjetConfig.pairs)) {
					if (!v || typeof v !== 'object') continue;
					const old = oldPairs[d] || {};
					const pair = {};
					for (const f of ['apiKey', 'secretKey', 'accountEmail']) {
						const val = v[f];
						pair[f] = (typeof val === 'string' && val.includes('******')) ? (old[f] || '') : (val || '');
					}
					if (pair.apiKey || pair.secretKey) newPairs[d] = pair;
				}
				mailjetConfig = { pairs: newPairs };
			}
		}

		let sendProviderConfig = { ...(settingData.sendProviderConfig || {}) };
		if (params.sendProviderConfig && typeof params.sendProviderConfig === 'object') {
			for (const [k, v] of Object.entries(params.sendProviderConfig)) {
				// 带 ****** 的是前端回显的脱敏值，不是真实密钥，跳过不覆盖
				if (typeof v === 'string' && v.includes('******')) continue;
				sendProviderConfig[k] = v;
			}
		}

		params.resendTokens = JSON.stringify(resendTokens);
		params.sendkitTokens = JSON.stringify(sendkitTokens);
		params.brevoTokens = JSON.stringify(brevoTokens);
		params.notifyFlags = JSON.stringify(notifyFlags);
		params.globalForward = JSON.stringify(globalForward);
		params.backupConfig = JSON.stringify(backupConfig);
		params.attStorage = JSON.stringify(attStorage);
		params.oauthConfig = JSON.stringify(oauthConfig);
		params.noticeConfig = JSON.stringify(noticeConfig);
		params.tgConfig = JSON.stringify(tgConfig);
		params.verifyConfig = JSON.stringify(verifyConfig);
		params.webhookConfig = JSON.stringify(webhookConfig);
		params.blacklistConfig = JSON.stringify(blacklistConfig);
		params.autoCleanConfig = JSON.stringify(autoCleanConfig);
		params.aiCodeConfig = JSON.stringify(aiCodeConfig);
		params.emailPrefixConfig = JSON.stringify(emailPrefixConfig);
		params.loginVerifyConfig = JSON.stringify(loginVerifyConfig);
		params.mailjetConfig = JSON.stringify(mailjetConfig);
		params.sendProviderConfig = JSON.stringify(sendProviderConfig);

		// 旧版平铺列已打包进 JSON 列，旧客户端可能还带这些字段，删掉避免写不存在的列
		delete params.notifyStatus;
		delete params.adminDelNotify;
		delete params.forwardFailNotify;
		delete params.backupFailNotify;
		delete params.forwardEmail;
		delete params.forwardStatus;
		delete params.ruleEmail;
		delete params.ruleType;
		delete params.autoBackup;
		delete params.backupType;
		delete params.backupBucket;
		delete params.backupRegion;
		delete params.backupEndpoint;
		delete params.backupS3AccessKey;
		delete params.backupS3SecretKey;
		delete params.backupForcePathStyle;
		delete params.backupR2AccountId;
		delete params.backupR2Bucket;
		delete params.backupR2AccessKey;
		delete params.backupR2SecretKey;
		delete params.backupWebdavUrl;
		delete params.backupWebdavUsername;
		delete params.backupWebdavPassword;
		delete params.bucket;
		delete params.region;
		delete params.endpoint;
		delete params.s3AccessKey;
		delete params.s3SecretKey;
		delete params.forcePathStyle;
		delete params.attStorageType;
		delete params.r2AccountId;
		delete params.r2Bucket;
		delete params.r2AccessKey;
		delete params.r2SecretKey;
		delete params.webdavUrl;
		delete params.webdavUsername;
		delete params.webdavPassword;
		delete params.linuxdoClientId;
		delete params.linuxdoClientSecret;
		delete params.linuxdoSwitch;
		delete params.githubClientId;
		delete params.githubClientSecret;
		delete params.githubSwitch;
		delete params.googleClientId;
		delete params.googleClientSecret;
		delete params.googleSwitch;
		delete params.noticeTitle;
		delete params.noticeContent;
		delete params.noticeType;
		delete params.noticeDuration;
		delete params.noticePosition;
		delete params.noticeOffset;
		delete params.noticeWidth;
		delete params.notice;
		delete params.tgBotToken;
		delete params.tgChatId;
		delete params.tgBotStatus;
		delete params.customDomain;
		delete params.tgMsgFrom;
		delete params.tgMsgTo;
		delete params.tgMsgText;
		delete params.addEmailVerify;
		delete params.registerVerify;
		delete params.regVerifyCount;
		delete params.addVerifyCount;
		delete params.webhookUrl;
		delete params.webhookStatus;
		delete params.webhookRetry;
		delete params.webhookSecret;
		delete params.blackSubject;
		delete params.blackContent;
		delete params.blackFrom;
		delete params.autoCleanDays;
		delete params.autoCleanExclude;
		delete params.auditCleanDays;
		delete params.trashCleanDays;
		delete params.aiCode;
		delete params.aiCodeFilter;
		delete params.minEmailPrefix;
		delete params.emailPrefixFilter;
		delete params.loginVerify;
		delete params.loginVerifyCount;
		delete params.domainSendProvider;

		await orm(c).update(setting).set({ ...params }).returning().get();
		await this.refresh(c);
	},

	async deleteBackground(c) {

		const { background } = await this.query(c);
		if (!background) return

		// 外链与壁纸库（preset:<id>）没有存对象，直接清设置即可
		if (background.startsWith('http') || background.startsWith('preset:')) {
			await orm(c).update(setting).set({ background: '' }).run();
			await this.refresh(c)
			return;
		}

		if (background) {
			await r2Service.delete(c,background)
			await orm(c).update(setting).set({ background: '' }).run();
			await this.refresh(c)
		}
	},

	async setBackground(c, params) {

		let { background } = params

		await this.deleteBackground(c);

		// 外链与壁纸库（preset:<id>）直接存值；其余当作 base64 图片上传存对象
		if (background && !background.startsWith('http') && !background.startsWith('preset:')) {

			const file = fileUtils.base64ToFile(background)

			const arrayBuffer = await file.arrayBuffer();
			background = constant.BACKGROUND_PREFIX + await fileUtils.getBuffHash(arrayBuffer) + fileUtils.getExtFileName(file.name);


			await r2Service.putObj(c, background, arrayBuffer, {
				contentType: file.type,
				cacheControl: `public, max-age=31536000, immutable`,
				contentDisposition: `inline; filename="${file.name}"`
			});

		}

		await orm(c).update(setting).set({ background }).run();
		await this.refresh(c);
		return background;
	},

	async setBlacklist(c, params) {
		// 入参仍是 3 个平铺字段（前端黑名单弹窗的约定不变），内部合并进 blacklistConfig JSON 列再写库
		const { blackSubject, blackContent, blackFrom } = params
		const merged = { ...this.blacklistConfig(await this.query(c)) };
		if (blackSubject !== undefined) merged.blackSubject = blackSubject;
		if (blackContent !== undefined) merged.blackContent = blackContent;
		if (blackFrom !== undefined) merged.blackFrom = blackFrom;
		await orm(c).update(setting).set({ blacklistConfig: JSON.stringify(merged) }).run();
		await this.refresh(c);
		return this.get(c);
	},

	async websiteConfig(c) {

		const settingRow = await this.get(c);
		const token = await userContext.getToken(c);

		return {
			register: settingRow.register,
			title: settingRow.title,
			manyEmail: settingRow.manyEmail,
			addEmail: settingRow.addEmail,
			autoRefresh: settingRow.autoRefresh,
			addEmailVerify: this.verifyConfig(settingRow).addEmailVerify,
			registerVerify: this.verifyConfig(settingRow).registerVerify,
			loginVerify: this.loginVerifyConfig(settingRow).loginVerify,
			send: settingRow.send,
			r2Domain: settingRow.r2Domain,
			siteKey: settingRow.siteKey,
			background: settingRow.background,
			loginOpacity: settingRow.loginOpacity,
			domainList: settingRow.loginDomain === 1 && !token ? [] : settingRow.domainList,
			regKey: settingRow.regKey,
			regVerifyOpen: settingRow.regVerifyOpen,
			addVerifyOpen: settingRow.addVerifyOpen,
			loginVerifyOpen: settingRow.loginVerifyOpen,
			noticeTitle: this.noticeConfig(settingRow).noticeTitle,
			noticeContent: this.noticeConfig(settingRow).noticeContent,
			noticeType: this.noticeConfig(settingRow).noticeType,
			noticeDuration: this.noticeConfig(settingRow).noticeDuration,
			noticePosition: this.noticeConfig(settingRow).noticePosition,
			noticeWidth: this.noticeConfig(settingRow).noticeWidth,
			noticeOffset: this.noticeConfig(settingRow).noticeOffset,
			notice: this.noticeConfig(settingRow).notice,
			loginDomain: settingRow.loginDomain,
			linuxdoClientId: this.oauthConfig(settingRow).linuxdoClientId,
			linuxdoSwitch: this.oauthConfig(settingRow).linuxdoSwitch,
			githubClientId: this.oauthConfig(settingRow).githubClientId,
			githubSwitch: this.oauthConfig(settingRow).githubSwitch,
			googleClientId: this.oauthConfig(settingRow).googleClientId,
			googleSwitch: this.oauthConfig(settingRow).googleSwitch,
			minEmailPrefix: this.emailPrefixConfig(settingRow).minEmailPrefix,
			projectLink: settingRow.projectLink,
			adminDelNotify: this.notifyFlag(settingRow, 'adminDelNotify'),
			autoBackup: this.backupConfig(settingRow).autoBackup
		};
	},

};

export default settingService;
