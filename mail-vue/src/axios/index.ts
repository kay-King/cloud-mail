import axios, { type AxiosError, type AxiosResponse } from "axios";
import router from "@/router";
import i18n from "@/i18n/index";
import { useSettingStore } from "@/store/setting";
import { pruneStaleCurrentAccount } from "@/utils/saved-accounts";
import type { HttpClient, RequestConfig } from "@/types/request";

// fork 扩展：raw 请求（如文件下载）直接返回完整响应，不按业务码拆包。
// types/request.ts 的 RequestConfig 尚无 raw 字段，这里本地扩展。
export interface RawRequestConfig extends RequestConfig {
  raw?: boolean;
}

const httpInstance = axios.create({
  baseURL: import.meta.env.VITE_BASE_URL,
  // 全局 60 秒超时：请求挂起不再无限等下去（拦截器里已有 ECONNABORTED 提示文案）；
  // 上传/导出类长请求在各自调用处单独放宽
  timeout: 60 * 1000,
});

httpInstance.interceptors.request.use((config) => {
  const { lang } = useSettingStore();
  config.headers.Authorization = `${localStorage.getItem("token")}`;
  config.headers["accept-language"] = lang;
  return config;
});

function showError(message: string, type: "error" | "warning" = "error") {
  ElMessage({ message, type, plain: true, grouping: true, repeatNum: -4 });
}

function requestErrorMessage(error: AxiosError) {
  if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
    return i18n.global.t("timeoutErrorMsg");
  }
  if (error.code === "ERR_NETWORK" || error.message?.includes("Network Error")) {
    return i18n.global.t("networkErrorMsg");
  }
  return i18n.global.t(error.response ? "serverBusyErrorMsg" : "reqFailErrorMsg");
}

httpInstance.interceptors.response.use(
  (res: AxiosResponse) => {
    const { data, config } = res;
    // raw 请求（如文件下载）直接返回完整响应，不按业务码拆包
    if ((config as RawRequestConfig).raw) return res;
    // Worker 也会用 HTTP 200 返回业务错误，只有业务成功时才能解包。
    if (data?.code === 200) return data.data;

    const failure: { code: number; message: string } =
      typeof data?.code === "number" && typeof data.message === "string"
        ? data
        : { code: 500, message: i18n.global.t("reqFailErrorMsg") };
    if (!(config as RequestConfig).noMsg) {
      const { code, message } = failure;
      showError(message, code === 403 ? "warning" : "error");
      if (code === 401) {
        localStorage.removeItem("token");
        // token 已失效：清掉该账号的保存记录，下次切换不再撞上过期 token
        pruneStaleCurrentAccount();
        void router.replace("/login");
      }
    }
    return Promise.reject(failure);
  },
  (error: AxiosError<{ message?: string }>) => {
    if (axios.isCancel(error)) return Promise.reject(error);
    if (error.status === 403) {
      // 发信被拒（无发信权限）不整页重载，写信内容还在（上游 ba88d25）
      if (error.config?.url === "/email/send") {
        return Promise.reject({
          code: 403,
          message:
            error.response?.data?.message || i18n.global.t("noSendPermission"),
        });
      }
      // 403 就整页重载：持续 403（CF 质询/限流未解除）时重载后还会 403，形成刷新循环；
      // 60 秒内只重载一次，第二次起只弹错不再重载
      const now = Date.now();
      const last = Number(sessionStorage.getItem("cloudMail403ReloadAt") || 0);
      if (now - last > 60000) {
        sessionStorage.setItem("cloudMail403ReloadAt", String(now));
        location.reload();
      } else {
        ElMessage({
          message: i18n.global.t("forbiddenMsg"),
          type: "error",
          plain: true,
          grouping: true,
        });
      }
      return Promise.reject(error);
    }
    const config = error.config as RequestConfig | undefined;
    if (!config?.noMsg) {
      showError(requestErrorMessage(error));
    }
    return Promise.reject(error);
  },
);

export default httpInstance as unknown as HttpClient;
