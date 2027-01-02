<template>
  <div class="header">
    <div class="header-btn">
      <hanburger @click="changeAside"></hanburger>
      <span class="breadcrumb-item">{{ breadcrumbTitle }}</span>
    </div>
    <div class="writer-box">
      <el-tooltip effect="dark" :content="$t('compose')">
        <el-button
          class="writer"
          size="default"
          :aria-label="$t('compose')"
          @click="openSend"
        >
          <el-icon :size="23">
            <Icon icon="hugeicons:quill-write-01"/>
          </el-icon>
        </el-button>
      </el-tooltip>
    </div>
    <email-search
      v-if="showInboxSearch"
      :store="emailStore"
      :search-options="inboxSearchOptions"
      :class="{ 'account-show': accountPanelShow }"
      @search="returnToList('email')"
      @reset="returnToList('email')"
    />
    <email-search
      v-else-if="showSentSearch"
      :store="sendStore"
      :search-options="sentSearchOptions"
      :class="{ 'account-show': accountPanelShow }"
      @search="returnToList('send')"
      @reset="returnToList('send')"
    />
    <email-search
      v-else-if="mailboxSearch"
      :key="mailboxSearch.key"
      :store="mailboxSearch.store"
      :search-options="mixedSearchOptions"
      :class="{ 'account-show': accountPanelShow }"
      @search="returnToList(mailboxSearch.target)"
      @reset="returnToList(mailboxSearch.target)"
    />
    <all-email-search
      v-else-if="showAllMailSearch"
      :class="{ 'account-show': accountPanelShow }"
      @search="returnToList('all-email')"
      @reset="returnToList('all-email')"
    />
    <audit-search
      v-else-if="showAuditSearch"
    />
    <att-search
      v-else-if="showAttSearch"
      :class="{ 'account-show': accountPanelShow }"
    />
    <div class="toolbar">
      <el-dropdown
        ref="userDropdownRef"
        trigger="click"
        :teleported="false"
        popper-class="detail-dropdown"
        @visible-change="userCardVisible = $event"
      >
        <div class="avatar">
          <div class="avatar-text">
            <div>{{ formatName(userStore.user?.email) }}</div>
          </div>
          <Icon class="setting-icon" icon="mingcute:down-small-fill" width="24" height="24"/>
        </div>
        <template #dropdown>
          <div class="user-details">
            <div class="details-avatar">
              {{ formatName(userStore.user?.email) }}
            </div>
            <div class="user-name">
              {{ userStore.user?.name }}
            </div>
            <div class="detail-email" @click="copyEmail(userStore.user?.email)">
              {{ userStore.user?.email }}
            </div>
            <div class="detail-user-type">
              <el-tag>{{ userStore.user?.role?.name }}</el-tag>
            </div>
            <div class="action-info">
              <div>
                <span style="margin-right: 10px">{{ $t('sendCount') }}</span>
                <span style="margin-right: 10px">{{ $t('accountCount') }}</span>
              </div>
              <div>
                <div>
                  <span v-if="sendCount" style="margin-right: 5px">{{ sendCount }}</span>
                  <el-tag>{{ sendType }}</el-tag>
                </div>
                <div>
                  <el-tag v-if="settingStore.settings.manyEmail === settingConst.manyEmail.CLOSE || settingStore.settings.addEmail === settingConst.addEmail.CLOSE">
                    {{ $t('disabled') }}
                  </el-tag>
                  <span v-else-if="accountCount && hasPerm('account:add')"
                        style="margin-right: 5px">{{ $t('totalUserAccount', {msg: accountCount}) }}</span>
                  <el-tag v-else-if="!accountCount && hasPerm('account:add')">{{ $t('unlimited') }}</el-tag>
                  <el-tag v-else-if="!hasPerm('account:add')">{{ $t('unauthorized') }}</el-tag>
                </div>
              </div>
            </div>
            <div class="account-switch">
              <div class="switch-title">{{ $t('switchAccount') }}</div>
              <AccountSwitcher/>
            </div>
            <div class="logout">
              <el-button type="primary" :loading="logoutLoading" @click="clickLogout">{{ $t('logOut') }}</el-button>
            </div>
          </div>
        </template>
      </el-dropdown>
    </div>
  </div>
</template>

<script setup lang="ts">
import { roleConst, settingConst } from '@entity-const'
import type { DropdownInstance } from 'element-plus'
import router from "@/router";
import hanburger from '@/components/hamburger/index.vue'
import {logout} from "@/request/login";
import {Icon} from "@iconify/vue";
import {useUiStore} from "@/store/ui";
import {useUserStore} from "@/store/user";
import {useRoute, type RouteLocationRaw} from "vue-router";
import {computed, onBeforeUnmount, onMounted, ref} from "vue";
import {useSettingStore} from "@/store/setting";
import {hasPerm} from "@/perm/perm"
import {useI18n} from "vue-i18n";
import {setExtend} from "@/utils/day"
import emailSearch from '@/components/email-search/index.vue'
import allEmailSearch from '@/components/all-email-search/index.vue'
import auditSearch from '@/components/audit-search/index.vue'
import attSearch from '@/components/att-search/index.vue'
import {useEmailStore} from '@/store/email'
import {useSendStore} from '@/store/send'
import {useFolderStore} from '@/store/folder'
import AccountSwitcher from '@/components/account-switcher/index.vue'
import {removeSavedAccount} from '@/utils/saved-accounts'

const {t} = useI18n();
const route = useRoute();
const settingStore = useSettingStore();
const userStore = useUserStore();
const uiStore = useUiStore();
const emailStore = useEmailStore()
const sendStore = useSendStore()
const folderStore = useFolderStore()
const logoutLoading = ref(false)
const userDropdownRef = ref<DropdownInstance | null>(null)
const userCardVisible = ref(false)
const outsidePointerEvents = ['mousedown', 'pointerup', 'mouseup', 'click', 'pointercancel']
let blockOutsideClick = false
const inboxSearchOptions = computed(() => [
  {label: t('subject'), type: 'subject'},
  {label: t('searchSummaryContent'), type: 'content'},
  {label: t('sender'), type: 'sender'},
  {label: t('searchSenderAddress'), type: 'senderAddress'},
])
const sentSearchOptions = computed(() => [
  {label: t('subject'), type: 'subject'},
  {label: t('searchSummaryContent'), type: 'content'},
  {label: t('searchRecipientAddress'), type: 'recipientAddress'},
])
// 草稿/星标/回收站/垃圾/文件夹的搜索选项：收发混合列表，发件人与收件地址都可搜（上游 dfe9d91）
const mixedSearchOptions = computed(() => [
  ...inboxSearchOptions.value,
  {label: t('searchRecipientAddress'), type: 'recipientAddress'},
])
const mailboxSearch = computed(() => {
  let key, target
  if (route.meta.name === 'draft') key = 'draft'
  else if (route.meta.name === 'star' || isMailboxDetail('starred')) key = 'star'
  else if (route.meta.name === 'trash' || isMailboxDetail('trash')) key = 'trash'
  else if (route.meta.name === 'spam' || isMailboxDetail('spam')) key = 'spam'
  else if (route.meta.name === 'folder' || isMailboxDetail('folder')) {
    const folderId = route.meta.name === 'folder'
      ? Number(route.params.id)
      : Number(emailStore.contentData.email?.folderId)
    if (!folderId) return null
    key = 'folder:' + folderId
    target = {name: 'folder', params: {id: folderId}}
  } else return null
  return {key, target: target ?? {name: key}, store: emailStore.mailboxSearch(key)}
})
const accountPanelShow = computed(() => uiStore.accountShow && settingStore.settings.manyEmail === settingConst.manyEmail.OPEN && hasPerm('account:query'))
const showInboxSearch = computed(() =>
  route.meta.name === 'email' || isMailboxDetail('inbox')
)
const showSentSearch = computed(() =>
  route.meta.name === 'send' || isMailboxDetail('sent')
)
const showAllMailSearch = computed(() =>
  route.meta.name === 'all-email' || isMailboxDetail('all-mail')
)
const showAuditSearch = computed(() =>
  route.meta.name === 'audit'
)
const showAttSearch = computed(() =>
  route.meta.name === 'attachments' || route.meta.name === 'all-attachments'
)


function isMailboxDetail(mailbox: string) {
  return route.meta.name === 'content' && route.params.mailbox === mailbox
}

function returnToList(target: RouteLocationRaw) {
  if (route.meta.name !== 'content') return
  router.push(typeof target === 'string' ? {name: target} : target)
}

// 文件夹视图的面包屑显示文件夹名（不是固定的「我的文件夹」），
// 文件夹还没加载到时先显示「我的文件夹」，加载完自动更新
const breadcrumbTitle = computed(() => {
  if (route.meta.name === 'folder') {
    const f = folderStore.folders.find(x => x.folderId === Number(route.params.id))
    return f ? f.name : t('myFolders')
  }
  if (route.meta.name === 'content' && route.params.mailbox === 'folder') {
    // 详情路由只带 mailbox='folder'，文件夹 id 取当前邮件的 folderId
    const f = folderStore.folders.find(x => x.folderId === Number(emailStore.contentData.email?.folderId))
    return f ? f.name : t('myFolders')
  }
  return t(route.meta.title ?? '')
})

const accountCount = computed(() => {
  return userStore.user?.role?.accountCount
})

const sendType = computed(() => {

  if (!userStore.canSendEmail) {
    return t('unauthorized')
  }

  if (settingStore.settings.send === settingConst.send.CLOSE) {
    return t('disabled')
  }

  if (userStore.user?.role?.sendType === roleConst.sendType.INTERNAL) {
    return t('sendInternal')
  }

  if (!userStore.user?.role?.sendCount) {
    return t('unlimited')
  }

  if (userStore.user?.role?.sendType === roleConst.sendType.DAY) {
    return t('daily')
  }

  if (userStore.user?.role?.sendType === roleConst.sendType.COUNT) {
    return t('total')
  }
})

const sendCount = computed(() => {


  if (!userStore.canSendEmail) {
    return null
  }

  if (userStore.user?.role?.sendType === roleConst.sendType.INTERNAL) {
    return null
  }

  if (!userStore.user?.role?.sendCount) {
    return null
  }

  if (settingStore.settings.send === settingConst.send.CLOSE) {
    return null
  }

  return userStore.user?.sendCount + '/' + userStore.user?.role?.sendCount
})

async function copyEmail(email = '') {
  try {
    await navigator.clipboard.writeText(email);
    ElMessage({
      message: t('copySuccessMsg'),
      type: 'success',
      plain: true,
    })
  } catch (err) {
    console.error(`${t('copyFailMsg')}:`, err);
    ElMessage({
      message: t('copyFailMsg'),
      type: 'error',
      plain: true,
    })
  }
}

function changeLang(lang: 'zh' | 'en') {
  setExtend(lang === 'en' ? 'en' : 'zh-cn')
  settingStore.lang = lang
}

function openSend() {
  uiStore.writerRef?.open()
}

function changeAside() {
  uiStore.toggleAside()
}

function clickLogout() {
  logoutLoading.value = true
  logout().then(() => {
    localStorage.removeItem("token")
    // 已退出：该账号不再出现在切换列表里（token 服务端已作废）
    removeSavedAccount(userStore.user?.email ?? '')
    router.replace('/login')
  }).finally(() => {
    logoutLoading.value = false
  })
}

function formatName(email = '') {
  return email[0]?.toUpperCase() || ''
}

function isInsideUserCard(target: EventTarget | null) {
  const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null
  if (!(element instanceof Element)) return false
  if (userDropdownRef.value?.$el?.contains(element)) return true
  return !!element.closest('.detail-dropdown')
}

function handleUserCardPointerDown(event: PointerEvent) {
  blockOutsideClick = userCardVisible.value && !isInsideUserCard(event.target)
  if (!blockOutsideClick) return

  event.preventDefault()
  event.stopPropagation()
  userDropdownRef.value?.handleClose()
}

function handleUserCardPointerEvent(event: Event) {
  if (!blockOutsideClick) return
  event.preventDefault()
  event.stopPropagation()
  if (event.type === 'pointerup' || event.type === 'pointercancel') {
    setTimeout(() => {
      blockOutsideClick = false
    })
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', handleUserCardPointerDown, true)
  outsidePointerEvents.forEach(type => {
    document.addEventListener(type, handleUserCardPointerEvent, true)
  })
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleUserCardPointerDown, true)
  outsidePointerEvents.forEach(type => {
    document.removeEventListener(type, handleUserCardPointerEvent, true)
  })
})

</script>
<style>
.detail-dropdown {
  color: var(--el-text-color-primary) !important;
}

/* 与邮件搜索同款定位：绝对定位不占顶栏网格，左缘 259px 对齐列表 */
.att-header-search {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  z-index: 10;
  width: min(450px, calc(100% - 20px));
  height: 36px;
}

@media (min-width: 768px) {
  .att-header-search {
    left: 259px;
  }
}

.att-header-search :deep(.el-input__wrapper) {
  border-radius: 8px;
}
</style>
<style lang="scss" scoped>

:deep(.el-popper.is-pure) {
  border-radius: 6px;
}

.user-details {
  width: 250px;
  font-size: 14px;
  display: grid;
  grid-template-columns: 1fr;
  justify-items: center;

  .user-name {
    font-weight: bold;
    margin-top: 10px;
    padding-left: 20px;
    padding-right: 20px;
    width: 250px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    text-align: center;
  }

  .detail-user-type {
    margin-top: 10px;
  }

  .action-info {
    width: 100%;
    display: grid;
    grid-template-columns: auto auto;
    margin-top: 10px;

    > div:first-child {
      display: grid;
      align-items: center;
      gap: 10px;
    }

    > div:last-child {
      display: grid;
      gap: 10px;
      text-align: center;

      > div {
        display: flex;
        align-items: center;
      }
    }
  }

  .detail-email {
    padding-left: 20px;
    padding-right: 20px;
    width: 250px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    text-align: center;
    color: var(--regular-text-color);
    cursor: pointer;
  }

  .account-switch {
    width: 100%;
    margin-top: 16px;
    padding-left: 10px;
    padding-right: 10px;

    .switch-title {
      font-weight: bold;
      text-align: left;
      margin-bottom: 6px;
    }
  }

  .logout {
    margin-top: 20px;
    width: 100%;
    padding-left: 10px;
    padding-right: 10px;
    padding-bottom: 10px;

    .el-button {
      border-radius: 6px;
      height: 28px;
      width: 100%;
    }
  }

  .details-avatar {
    margin-top: 20px;
    height: 40px;
    width: 40px;
    background: var(--el-bg-color);
    color: var(--el-text-color-primary);
    border: 1px solid var(--dark-border);
    font-size: 18px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 10px;
  }
}


.header {
  text-align: right;
  font-size: 12px;
  display: grid;
  height: 100%;
  gap: 10px;
  grid-template-columns: auto 1fr;
  position: relative;
}

@media (max-width: 767px) {
  .header {
    display: flex;
    align-items: center;
  }

  .header-btn {
    flex: 1;
  }

  .toolbar {
    padding-left: 5px;
    flex-shrink: 0;
  }
}

.writer-box {
  display: none;

  @media (max-width: 767px) {
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-left: 0;
    flex-shrink: 0;

    .writer {
      width: 32px;
      height: 32px;
      padding: 0;
      border: none;
      background: transparent;
      box-shadow: none;
      --el-button-bg-color: transparent;
      --el-button-border-color: transparent;
      --el-button-hover-bg-color: transparent;
      --el-button-hover-border-color: transparent;
      --el-button-active-bg-color: transparent;
      --el-button-active-border-color: transparent;
      --el-button-outline-color: transparent;
    }
  }
}

.header-btn {
  display: inline-flex;
  align-items: center;
  height: 100%;
  min-width: 0;
}

.breadcrumb-item {
  font-weight: bold;
  font-size: 17px; /* 2026-11-21 用户觉得 14px 太小，放大一档 */
  color: var(--el-text-color-primary);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.toolbar {
  display: flex;
  justify-content: end;
  align-items: center;
  gap: 15px;
  @media (max-width: 767px) {
    gap: 10px;
  }

  .icon-item {
    align-self: center;
    width: 30px;
    height: 30px;
    border-radius: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }

  .icon-item:hover {
    background: var(--base-fill);
  }

  .avatar {
    display: flex;
    align-items: center;
    cursor: pointer;

    .avatar-text {
      box-sizing: border-box;
      background: var(--el-bg-color);
      color: var(--el-text-color-primary);
      height: 32px;
      width: 32px;
      display: flex;
      justify-content: center;
      align-items: center;
      border-radius: 8px;
      border: 1px solid var(--dark-border);
    }

    .setting-icon {
      position: relative;
      top: 0;
      margin-right: 10px;
      bottom: 10px;
    }
  }

}

.el-tooltip__trigger:first-child:focus-visible {
  outline: unset;
}
</style>
