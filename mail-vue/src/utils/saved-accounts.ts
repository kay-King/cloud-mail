// 已保存登录账号：每个登过的邮箱存一份 token，点一下就能切换，不用重新输密码。
// 只存 localStorage，与现有单 token 同一级别暴露，不新增风险面；token 绝不写进日志与文件。
// 切换不调服务端退出接口：旧账号的 token 保持有效，下次还能一键切回来。

const SAVED_ACCOUNTS_KEY = 'savedAccounts'
const CURRENT_ACCOUNT_KEY = 'currentAccountEmail'
export const ADDING_ACCOUNT_KEY = 'addingAccount'

interface SavedAccountInfo {
  token: string;
  name?: string;
  addedAt?: number;
}

function readMap(): Record<string, SavedAccountInfo> {
  try {
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch (e) {
    return {}
  }
}

function writeMap(map: Record<string, SavedAccountInfo>) {
  try {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(map))
  } catch (e) {
    // 存储不可用时静默失败：切换功能不可用，但不影响正常登录
  }
}

export interface SavedAccount {
  email: string;
  token: string;
  name: string;
  addedAt: number;
}

export function getSavedAccounts(): SavedAccount[] {
  const map = readMap()
  return Object.entries(map)
    .map(([email, info]) => ({
      email,
      token: info?.token || '',
      name: info?.name || '',
      addedAt: info?.addedAt || 0,
    }))
    .filter(a => a.email && a.token)
    .sort((a, b) => a.addedAt - b.addedAt)
}

export function saveAccount(email: string, token: string, name?: string | null) {
  if (!email || !token) return
  const map = readMap()
  map[email] = {
    token,
    name: name || map[email]?.name || '',
    addedAt: map[email]?.addedAt || Date.now(),
  }
  writeMap(map)
  setCurrentAccountEmail(email)
}

export function removeSavedAccount(email: string) {
  if (!email) return
  const map = readMap()
  delete map[email]
  writeMap(map)
  if (getCurrentAccountEmail() === email) {
    try {
      localStorage.removeItem(CURRENT_ACCOUNT_KEY)
    } catch (e) {
    }
  }
}

export function getCurrentAccountEmail() {
  try {
    return localStorage.getItem(CURRENT_ACCOUNT_KEY) || ''
  } catch (e) {
    return ''
  }
}

export function setCurrentAccountEmail(email: string) {
  try {
    if (email) localStorage.setItem(CURRENT_ACCOUNT_KEY, email)
    else localStorage.removeItem(CURRENT_ACCOUNT_KEY)
  } catch (e) {
  }
}

// 切换账号：换当前 token 后整页重载（最稳，全部 store 重新按新账号加载）
export function switchAccount(email: string) {
  const account = getSavedAccounts().find(a => a.email === email)
  if (!account) return false
  try {
    localStorage.setItem('token', account.token)
  } catch (e) {
    return false
  }
  setCurrentAccountEmail(email)
  location.reload()
  return true
}

// 退出指定账号：先清本地（列表立刻更新，不等服务端往返），再发服务端作废请求。
// 服务端作废不等它回来：失败也无妨，token 副本已丢，等同退出（服务端残留随过期失效）。
// 返回退出的是否为当前账号：是则调用方负责退回登录页。
export function logoutSavedAccount(email: string) {
  const account = getSavedAccounts().find(a => a.email === email)
  if (!account) return false
  const isCurrent = getCurrentAccountEmail() === email
    || (!getCurrentAccountEmail() && localStorage.getItem('token') === account.token)
  removeSavedAccount(email)
  if (isCurrent) {
    try {
      localStorage.removeItem('token')
    } catch (e) {
    }
    setCurrentAccountEmail('')
  }
  fetch(`${import.meta.env.VITE_BASE_URL}/logout`, {
    method: 'DELETE',
    headers: {Authorization: account.token},
  }).catch(() => {})
  return isCurrent
}

// token 失效（401）时清掉当前账号的保存记录，避免下次切换又撞上过期 token
export function pruneStaleCurrentAccount() {
  const email = getCurrentAccountEmail()
  if (email) removeSavedAccount(email)
}

export function isAddingAccount() {
  try {
    return sessionStorage.getItem(ADDING_ACCOUNT_KEY) === '1'
  } catch (e) {
    return false
  }
}

export function setAddingAccount(on: boolean) {
  try {
    if (on) sessionStorage.setItem(ADDING_ACCOUNT_KEY, '1')
    else sessionStorage.removeItem(ADDING_ACCOUNT_KEY)
  } catch (e) {
  }
}
