import axios from "axios";
import {sleep} from '@/utils/time-utils.js'
import router from "@/router";
import i18n from "@/i18n/index.js";
import {useSettingStore} from "@/store/setting.js";
import {pruneStaleCurrentAccount} from "@/utils/saved-accounts.js";

let http = axios.create({
    baseURL: import.meta.env.VITE_BASE_URL,
    // 全局 30 秒超时：请求挂起不再无限等下去（拦截器里已有 ECONNABORTED 提示文案）；
    // 上传/导出类长请求在各自调用处单独放宽
    timeout: 60 * 1000
});

http.interceptors.request.use(async config => {
    if (import.meta.env.DEV) await sleep(1500)
    const { lang } = useSettingStore();
    config.headers.Authorization = `${localStorage.getItem('token')}`
    config.headers['accept-language'] = lang
    return config
})

http.interceptors.response.use((res) => {

        return new Promise((resolve, reject) => {

            // raw 请求（如文件下载）直接返回完整响应，不按业务码拆包
            if (res.config.raw) {
                resolve(res)
                return
            }

            const noMsg = res.config.noMsg;
            const data = res.data

            if (noMsg) {

                data.code === 200 ? resolve(data.data) : reject(data)

            } else if (data.code === 401) {
                ElMessage({
                    message: data.message,
                    type: 'error',
                    plain: true,
                    grouping: true,
                    repeatNum: -4,
                })
                localStorage.removeItem('token')
                // token 已失效：清掉该账号的保存记录，下次切换不再撞上过期 token
                pruneStaleCurrentAccount()
                router.replace('/login')
                reject(data)
            } else if (data.code === 403) {
                ElMessage({
                    message: data.message,
                    type: 'warning',
                    plain: true,
                    grouping: true,
                    repeatNum: -4,
                })
                reject(data)

            } else if (data.code === 502) {
                ElMessage({
                    dangerouslyUseHTMLString: true,
                    message: data.message,
                    type: 'error',
                    plain: true,
                    grouping: true,
                    repeatNum: -4,
                })
                reject(data)
            } else if (data.code !== 200) {
                ElMessage({
                    message: data.message,
                    type: 'error',
                    plain: true,
                    grouping: true,
                    repeatNum: -4,
                })
                reject(data)
            }
            resolve(data.data)
        })
    },
    (error) => {

        if (axios.isCancel(error)) return Promise.reject(error)
        if (error.status === 403) {
            // 发信被拒（无发信权限）不整页重载，写信内容还在（上游 ba88d25）
            if (error.config?.url === '/email/send') {
                return Promise.reject({code: 403, message: error.response?.data?.message || i18n.global.t('noSendPermission')})
            }
            // 403 就整页重载：持续 403（CF 质询/限流未解除）时重载后还会 403，形成刷新循环；
            // 60 秒内只重载一次，第二次起只弹错不再重载
            const now = Date.now()
            const last = Number(sessionStorage.getItem('cloudMail403ReloadAt') || 0)
            if (now - last > 60000) {
                sessionStorage.setItem('cloudMail403ReloadAt', String(now))
                location.reload();
            } else {
                ElMessage({
                    message: i18n.global.t('forbiddenMsg'),
                    type: 'error',
                    plain: true,
                    grouping: true,
                })
            }
            return;
        }

        const noMsg = error.config?.noMsg;

        if (noMsg) {
            return Promise.reject(error)
        } else if (error.message.includes('Network Error')) {
            ElMessage({
                message: i18n.global.t('networkErrorMsg'),
                type: 'error',
                plain: true,
                grouping: true,
                repeatNum: -4,
            })
        } else if (error.code === 'ECONNABORTED') {
            ElMessage({
                message: i18n.global.t('timeoutErrorMsg'),
                type: 'error',
                plain: true,
                grouping: true
            })
            ElMessage.error('')
        } else if (error.response) {
            ElMessage({
                message: i18n.global.t('serverBusyErrorMsg'),
                type: 'error',
                plain: true,
                grouping: true,
                repeatNum: -4,
            })
        } else {
            ElMessage({
                message: i18n.global.t('reqFailErrorMsg'),
                type: 'error',
                plain: true,
                grouping: true,
                repeatNum: -4,
            })
        }
        return Promise.reject(error)
    })

export default http


