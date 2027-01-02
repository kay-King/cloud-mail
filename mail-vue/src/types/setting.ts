import type {
  AiCodeConfig,
  AttStorageConfig,
  AutoCleanConfig,
  BackupConfig,
  BlacklistConfig,
  EmailPrefixConfig,
  GlobalForwardConfig,
  LoginVerifyConfig,
  MailjetConfig,
  NoticeConfig,
  NotifyFlags,
  OAuthConfig,
  SendProviderConfig,
  SettingVo,
  TgConfig,
  VerifyConfig,
  WebhookConfig,
} from "@entity/vo/setting";

export type Language = "zh" | "en";
export type NoticeSettings = NoticeConfig;

// 设置更新：平铺列与打包组都可局部提交，组内字段也可只传一部分
// （后端 set() 按组逐字段合并）。emailPrefixFilter 提交时可传数组，后端拼回字符串。
export type SettingUpdate = Partial<
  Omit<
    SettingVo,
    | "notifyFlags"
    | "globalForward"
    | "backupConfig"
    | "attStorage"
    | "oauthConfig"
    | "noticeConfig"
    | "tgConfig"
    | "verifyConfig"
    | "webhookConfig"
    | "blacklistConfig"
    | "autoCleanConfig"
    | "aiCodeConfig"
    | "emailPrefixConfig"
    | "loginVerifyConfig"
    | "sendProviderConfig"
    | "mailjetConfig"
  >
> & {
  notifyFlags?: Partial<NotifyFlags>;
  globalForward?: Partial<GlobalForwardConfig>;
  backupConfig?: Partial<BackupConfig>;
  attStorage?: Partial<AttStorageConfig>;
  oauthConfig?: Partial<OAuthConfig>;
  noticeConfig?: Partial<NoticeConfig>;
  tgConfig?: Partial<TgConfig>;
  verifyConfig?: Partial<VerifyConfig>;
  webhookConfig?: Partial<WebhookConfig>;
  blacklistConfig?: Partial<BlacklistConfig>;
  autoCleanConfig?: Partial<AutoCleanConfig>;
  aiCodeConfig?: Partial<AiCodeConfig>;
  emailPrefixConfig?: Partial<Omit<EmailPrefixConfig, "emailPrefixFilter">> & {
    emailPrefixFilter?: string | string[];
  };
  loginVerifyConfig?: Partial<LoginVerifyConfig>;
  sendProviderConfig?: Partial<SendProviderConfig>;
  mailjetConfig?: Partial<MailjetConfig>;
};

export interface SettingState {
  domainList: SettingVo["domainList"];
  settings: Partial<SettingVo>;
  lang: Language | "";
}
