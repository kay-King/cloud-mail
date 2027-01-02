import type { Setting } from '../setting';

// fork 的设置打包组：setting 表里这些列存 JSON 字符串，query()/get() 返回时已解析成
// 对象（见 setting-service 的 JSON_COLUMNS 与各 XxxConfig() helper，字段形状以 helper
// 返回值为准）。旧缓存/旧接口还可能带平铺的同名字段，SettingVo 里一并声明为可选。

export interface NotifyFlags {
	notifyStatus: number;
	adminDelNotify: number;
	forwardFailNotify: number;
	backupFailNotify: number;
}

export interface GlobalForwardConfig {
	forwardEmail: string;
	forwardStatus: number;
	ruleEmail: string;
	ruleType: number;
	ruleMatch: string;
}

export interface BackupConfig {
	autoBackup: number;
	backupType: string;
	backupBucket: string;
	backupRegion: string;
	backupEndpoint: string;
	backupS3AccessKey: string;
	backupS3SecretKey: string;
	backupForcePathStyle: number;
	backupR2AccountId: string;
	backupR2Bucket: string;
	backupR2AccessKey: string;
	backupR2SecretKey: string;
	backupWebdavUrl: string;
	backupWebdavUsername: string;
	backupWebdavPassword: string;
}

export interface AttStorageConfig {
	bucket: string;
	region: string;
	endpoint: string;
	s3AccessKey: string;
	s3SecretKey: string;
	forcePathStyle: number;
	attStorageType: string;
	r2AccountId: string;
	r2Bucket: string;
	r2AccessKey: string;
	r2SecretKey: string;
	webdavUrl: string;
	webdavUsername: string;
	webdavPassword: string;
}

export interface OAuthConfig {
	linuxdoClientId: string;
	linuxdoClientSecret: string;
	linuxdoSwitch: number;
	githubClientId: string;
	githubClientSecret: string;
	githubSwitch: number;
	googleClientId: string;
	googleClientSecret: string;
	googleSwitch: number;
}

export interface NoticeConfig {
	noticeTitle: string;
	noticeContent: string;
	noticeType: string;
	noticeDuration: number;
	noticePosition: string;
	noticeOffset: number;
	noticeWidth: number;
	notice: number;
}

export interface TgConfig {
	tgBotToken: string;
	tgChatId: string;
	tgBotStatus: number;
	customDomain: string;
	tgMsgFrom: string;
	tgMsgTo: string;
	tgMsgText: string;
}

export interface VerifyConfig {
	addEmailVerify: number;
	registerVerify: number;
	regVerifyCount: number;
	addVerifyCount: number;
}

export interface WebhookConfig {
	webhookUrl: string;
	webhookStatus: number;
	webhookRetry: number;
	webhookSecret: string;
}

export interface BlacklistConfig {
	blackSubject: string;
	blackContent: string;
	blackFrom: string;
}

export interface AutoCleanConfig {
	autoCleanDays: number;
	autoCleanExclude: string;
	auditCleanDays: number;
	trashCleanDays: number;
}

export interface AiCodeConfig {
	aiCode: number;
	aiCodeFilter: string;
}

export interface EmailPrefixConfig {
	minEmailPrefix: number;
	emailPrefixFilter: string;
}

export interface LoginVerifyConfig {
	loginVerify: number;
	loginVerifyCount: number;
}

export interface SendProviderConfig {
	domainSendProvider: Record<string, string>;
}

export interface MailjetPair {
	apiKey: string;
	secretKey: string;
	accountEmail: string;
}

export interface MailjetConfig {
	pairs: Record<string, MailjetPair>;
	// 旧版单对密钥（归一成 pairs['*'] 前的形状）
	apiKey?: string;
	secretKey?: string;
	accountEmail?: string;
}

export interface CachedSettingVo extends Omit<Setting, 'resendTokens' | 'sendkitTokens' | 'brevoTokens' | 'mailjetConfig' | 'notifyFlags' | 'globalForward' | 'backupConfig' | 'attStorage' | 'oauthConfig' | 'noticeConfig' | 'tgConfig' | 'verifyConfig' | 'webhookConfig' | 'blacklistConfig' | 'autoCleanConfig' | 'aiCodeConfig' | 'emailPrefixConfig' | 'loginVerifyConfig' | 'sendProviderConfig'> {
	resendTokens: Record<string, string>;
	sendkitTokens: Record<string, string>;
	brevoTokens: Record<string, string>;
	mailjetConfig: MailjetConfig;
	notifyFlags: NotifyFlags;
	globalForward: GlobalForwardConfig;
	backupConfig: BackupConfig;
	attStorage: AttStorageConfig;
	oauthConfig: OAuthConfig;
	noticeConfig: NoticeConfig;
	tgConfig: TgConfig;
	verifyConfig: VerifyConfig;
	webhookConfig: WebhookConfig;
	blacklistConfig: BlacklistConfig;
	autoCleanConfig: AutoCleanConfig;
	aiCodeConfig: AiCodeConfig;
	emailPrefixConfig: EmailPrefixConfig;
	loginVerifyConfig: LoginVerifyConfig;
	sendProviderConfig: SendProviderConfig;
	version: number;
	admin?: string;
}

export interface RuntimeSettingVo extends CachedSettingVo {
	// query() 把打包组里的过滤字符串拆成数组平铺返回
	emailPrefixFilter: string[];
	projectLink: boolean;
	domainList: string[];
}

// 平铺旧字段：打包前的列名/旧缓存形状，前端多处以 group 字段 ?? 平铺字段 ?? 默认值兜底。
export interface SettingFlatFields {
	notifyStatus?: number;
	adminDelNotify?: number;
	forwardFailNotify?: number;
	backupFailNotify?: number;
	forwardEmail?: string;
	forwardStatus?: number;
	ruleEmail?: string;
	ruleType?: number;
	ruleMatch?: string;
	autoBackup?: number;
	backupType?: string;
	backupBucket?: string;
	backupRegion?: string;
	backupEndpoint?: string;
	backupS3AccessKey?: string;
	backupS3SecretKey?: string;
	backupForcePathStyle?: number;
	backupR2AccountId?: string;
	backupR2Bucket?: string;
	backupR2AccessKey?: string;
	backupR2SecretKey?: string;
	backupWebdavUrl?: string;
	backupWebdavUsername?: string;
	backupWebdavPassword?: string;
	bucket?: string;
	region?: string;
	endpoint?: string;
	s3AccessKey?: string | null;
	s3SecretKey?: string | null;
	forcePathStyle?: number;
	attStorageType?: string;
	r2AccountId?: string;
	r2Bucket?: string;
	r2AccessKey?: string;
	r2SecretKey?: string;
	webdavUrl?: string;
	webdavUsername?: string;
	webdavPassword?: string;
	linuxdoClientId?: string;
	linuxdoClientSecret?: string;
	linuxdoSwitch?: number;
	githubClientId?: string;
	githubClientSecret?: string;
	githubSwitch?: number;
	googleClientId?: string;
	googleClientSecret?: string;
	googleSwitch?: number;
	noticeTitle?: string;
	noticeContent?: string;
	noticeType?: string;
	noticeDuration?: number;
	noticePosition?: string;
	noticeOffset?: number;
	noticeWidth?: number;
	notice?: number;
	tgBotToken?: string | null;
	tgChatId?: string;
	tgBotStatus?: number;
	customDomain?: string;
	tgMsgFrom?: string;
	tgMsgTo?: string;
	tgMsgText?: string;
	addEmailVerify?: number;
	registerVerify?: number;
	regVerifyCount?: number;
	addVerifyCount?: number;
	webhookUrl?: string;
	webhookStatus?: number;
	webhookRetry?: number;
	webhookSecret?: string;
	blackSubject?: string;
	blackContent?: string;
	blackFrom?: string;
	autoCleanDays?: number;
	autoCleanExclude?: string;
	auditCleanDays?: number;
	trashCleanDays?: number;
	aiCode?: number;
	aiCodeFilter?: string;
	minEmailPrefix?: number;
	loginVerify?: number;
	loginVerifyCount?: number;
	domainSendProvider?: Record<string, string>;
}

export interface SettingVo extends RuntimeSettingVo, SettingFlatFields {
	hasR2: boolean;
	hasCfEmail: boolean;
	regVerifyOpen: boolean;
	addVerifyOpen: boolean;
	loginVerifyOpen: boolean;
	storageType: 'S3' | 'R2' | 'WebDAV' | 'KV';
}

// 公开配置：平铺列 + 打包组里展开的字段（verify/notice/oauth/autoClean/emailPrefix），
// 与 settingService.websiteConfig() 的返回形状一致。
export interface WebsiteConfigVo {
	register: number;
	title: string;
	manyEmail: number;
	addEmail: number;
	autoRefresh: number;
	trashCleanDays: number;
	addEmailVerify: number;
	registerVerify: number;
	loginVerify: number;
	send: number;
	r2Domain: string | null;
	siteKey: string | null;
	background: string | null;
	loginOpacity: number | null;
	domainList: string[];
	regKey: number;
	regVerifyOpen: boolean;
	addVerifyOpen: boolean;
	loginVerifyOpen: boolean;
	noticeTitle: string;
	noticeContent: string;
	noticeType: string;
	noticeDuration: number;
	noticePosition: string;
	noticeWidth: number;
	noticeOffset: number;
	notice: number;
	loginDomain: number;
	linuxdoClientId: string;
	linuxdoSwitch: number;
	githubClientId: string;
	githubSwitch: number;
	googleClientId: string;
	googleSwitch: number;
	minEmailPrefix: number;
	projectLink: boolean;
	adminDelNotify: number;
	autoBackup: number;
}
