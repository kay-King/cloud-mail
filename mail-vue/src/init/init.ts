import { useUserStore } from "@/store/user";
import { useSettingStore } from "@/store/setting";
import { useAccountStore } from "@/store/account";
import { useEmailStore } from "@/store/email";
import { loginUserInfo } from "@/request/my";
import { permsToRouter } from "@/perm/perm";
import router from "@/router";
import { websiteConfig } from "@/request/setting";
import i18n from "@/i18n/index";
import { saveAccount } from "@/utils/saved-accounts";
import type { WebsiteConfigVo } from "@entity/vo/setting";
import type { UserInfoVo } from "@entity/vo/user";

// 网站配置加载失败时的兜底：用默认值继续启动，不要白屏
const FALLBACK_SETTING = {
  r2Domain: "",
  loginOpacity: 1.0,
  title: "Cloud Mail",
  domainList: [],
} as unknown as WebsiteConfigVo;

async function loadWebsiteConfig(): Promise<WebsiteConfigVo> {
  try {
    return await websiteConfig();
  } catch (e) {
    console.error("网站配置加载失败，使用默认配置", e);
    return { ...FALLBACK_SETTING };
  }
}

// 用户信息加载失败时重试一次；仍失败返回 null，由调用方降级处理
// 401 不重试：拦截器已删 token 并跳登录页，再发一次只是无 token 的重复请求
async function loadUserWithRetry(
  userStore: ReturnType<typeof useUserStore>,
): Promise<UserInfoVo | null> {
  try {
    const user = await loginUserInfo();
    userStore.loadFailed = false;
    return user;
  } catch (e) {
    const err = e as { code?: number; response?: { status?: number } };
    if (err?.code === 401 || err?.response?.status === 401) {
      userStore.loadFailed = true;
      return null;
    }
    console.error("用户信息加载失败，1.5 秒后重试", e);
  }
  await new Promise((resolve) => setTimeout(resolve, 1500));
  try {
    const user = await loginUserInfo();
    userStore.loadFailed = false;
    return user;
  } catch (e) {
    console.error("用户信息重试失败", e);
    userStore.loadFailed = true;
    return null;
  }
}

function applyUser(user: UserInfoVo, token: string | null) {
  const accountStore = useAccountStore();
  accountStore.currentAccountId = user.account.accountId;
  accountStore.currentAccount = user.account;
  useUserStore().user = user;
  if (token) {
    // 已登录的当前账号记进切换列表（升级后不用重新登录就出现在列表里）
    saveAccount(user.email, token, user.account?.name);
  }
  for (const route of permsToRouter(user.permKeys)) {
    router.addRoute("layout", route);
  }
}

export async function init() {
  document.title = "\u200B";

  const settingStore = useSettingStore();
  const userStore = useUserStore();

  const token = localStorage.getItem("token");
  if (!settingStore.lang) {
    let lang = navigator.language.split("-")[0];
    lang = lang === "zh" ? "zh" : "en";
    settingStore.lang = lang as "zh" | "en";
  }

  i18n.global.locale.value = settingStore.lang;

  if (token) {
    const [setting, user] = await Promise.all([
      loadWebsiteConfig(),
      loadUserWithRetry(userStore),
    ]);
    settingStore.settings = setting;
    settingStore.domainList = setting.domainList || [];
    document.title = setting.title || "Cloud Mail";

    if (user) {
      applyUser(user, token);
    }
  } else {
    const setting = await loadWebsiteConfig();
    settingStore.settings = setting;
    settingStore.domainList = setting.domainList || [];
    document.title = setting.title || "Cloud Mail";
  }
}

// fork 的 init 已内联用户信息加载、不再导出 initUser；保留上游导出供登录流程等调用方兼容，
// 内部走 fork 的重试/降级与账号保存逻辑。
export async function initUser() {
  const emailStore = useEmailStore();
  const userStore = useUserStore();
  emailStore.folders = [];
  emailStore.foldersLoaded = false;
  const user = await loadUserWithRetry(userStore);
  if (user) {
    applyUser(user, localStorage.getItem("token"));
    // 文件夹接口必填 accountId：等用户信息就绪后再拉，并行抢跑会弹「请求参数无效 (accountId)」
    await emailStore
      .loadFolders(user.account.accountId)
      .catch((error) => console.error(error));
  }
}
