<template>
  <div class="email-list-box" :class="{'with-accounts': scope}">
    <div class="scope-wrap" :class="{fill: !scope}" v-show="!scope || !scopeCollapsed">
      <admin-scope count-type="email" :all-label="$t('allMail')" @change="onScopeChange">

      </admin-scope>
    </div>
    <div class="email-scroll-wrap" v-if="scope">
    <emailScroll ref="sysEmailScroll"
                 :get-email-list="getEmailList"
                 :email-delete="allEmailDelete"
                 :show-star="false"
                 :show-unread="true"
                 show-user-info
                 show-status
                 actionLeft="4px"
                 :show-account-icon="!!scope" custom-account-toggle @account-toggle="toggleScopeCollapsed"
                 :time-sort="params.timeSort"
                 :item-height="65"
                 @jump="jumpContent"
                 @refresh-success="onRefreshSuccess"
                 @right-search="rightSearch"
                 :search-params="allEmailStore.searchParams"
                 :type="'all-email'"

    >
      <template #first>
        <el-dropdown trigger="click" placement="bottom-start" @command="onStatusChange">
          <button class="toolbar-btn">
            <span>{{ statusOptions.find(o => o.value === statusFilter)?.label }}</span>
            <Icon icon="fluent:chevron-down-16-regular" width="14" height="14"/>
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item v-for="opt in statusOptions" :key="opt.value" :command="opt.value">
                <span>{{ opt.label }}</span>
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </template>
    </emailScroll>
    </div>

  </div>
</template>

<script setup lang="ts">
import { settingConst, timeSortConst } from '@entity-const'
import type { AllEmailListDto } from '@entity/dto/email'
import type {MailScroll} from '@/store/email'
import type {EmailRow, MailStatus} from '@/types/email'
import {trimMailSearch} from '@/utils/mail-search'
import emailScroll from "@/components/email-scroll/index.vue"
import adminScope from "@/components/admin-scope/index.vue"
import {computed, defineOptions, reactive, ref, watch, onMounted, onBeforeUnmount, nextTick} from "vue";
import {useAllEmailStore} from "@/store/all-email";
import {useEmailStore} from "@/store/email";
import {useUiStore} from "@/store/ui";
import {
  allEmailList,
  allEmailDelete,
  allEmailLatest
} from "@/request/all-email";
import {Icon} from "@iconify/vue";
import router from "@/router/index";
import {useI18n} from 'vue-i18n';
import {sleep} from "@/utils/time-utils";
import {useSettingStore} from "@/store/setting";
import {allEmailWs, isAutoRefreshEnabled, type MailNotification} from "@/websocket/client";
import { applyRemoteOp } from "@/websocket/remote-op";

defineOptions({
  name: 'all-email'
})

const {t} = useI18n();
const emailStore = useEmailStore();
const uiStore = useUiStore();
const allEmailStore = useAllEmailStore();
const settingStore = useSettingStore();
const sysEmailScroll = ref<MailScroll | null>(null)
let pullTimer: number | null = null

onMounted(() => {
  emailStore.allEmailScroll = sysEmailScroll.value;
  // 全部邮件实时：连共享 hub，含无人收件；重连后补拉
  allEmailWs.start({
    isEnabled: () => isAutoRefreshEnabled(settingStore.settings.autoRefresh),
    onMessage: onWsMessage,
    onReconnect: () => schedulePullLatest(),
  });
})

onBeforeUnmount(() => {
  if (pullTimer) {
    window.clearTimeout(pullTimer)
    pullTimer = null
  }
  allEmailWs.stop()
})

watch(() => settingStore.settings.autoRefresh, () => {
  allEmailWs.sync()
})

function onRefreshSuccess() {
  allEmailWs.retryNow()
}

function onWsMessage(event: MailNotification) {
  // 远端操作事件（任一设备上删/标已读/星标等）：直接应用到各列表；
  // 发信时补拉（发件份是新行，增量拉进来）
  if (event?.type === 'mail_op') {
    applyRemoteOp(event, { pullLatest: () => schedulePullLatest() });
    return;
  }
  schedulePullLatest()
}

const params = reactive<Pick<AllEmailListDto, 'timeSort'>>({
  timeSort: timeSortConst.DESC,
})

// 下钻范围：null = 还在用户列表；{user, accountId} = 选中用户/邮箱（accountId 0 = 全部）
const scope = ref<{user: unknown, accountId: number} | null>(null)
const scopeCollapsed = ref(window.innerWidth <= 767 ? localStorage.getItem('adminScopeCollapsedMobile') !== '0' : localStorage.getItem('adminScopeCollapsed') === '1')

function toggleScopeCollapsed() {
  scopeCollapsed.value = !scopeCollapsed.value
  localStorage.setItem(window.innerWidth <= 767 ? 'adminScopeCollapsedMobile' : 'adminScopeCollapsed', scopeCollapsed.value ? '1' : '0')
}

function onScopeChange(next: {user: unknown, accountId: number} | null) {
  const wasMounted = !!scope.value
  scope.value = next
  if (next && wasMounted) {
    // 列表已挂载时切换邮箱：刷新成新邮箱的邮件（首次挂载时列表自己加载）
    nextTick(() => sysEmailScroll.value?.refreshList())
  }
}



watch(
  () => allEmailStore.searchParams,
  () => {
    sysEmailScroll.value?.refreshList?.()
  },
  {deep: true}
)



function rightSearch(type: string, value: string) {
  const typeMap: Record<string, string> = {name: 'sender', user: 'user', account: 'account', subject: 'subject'}
  allEmailStore.setSearchParams({
    text: trimMailSearch(value),
    type: typeMap[type] || 'subject',
    startDate: '',
    endDate: '',
  })
}

function jumpContent(email: EmailRow) {
  emailStore.contentData.email = { ...email }
  emailStore.contentData.delType = 'physics'
  emailStore.contentData.showStar = false
  emailStore.contentData.showReply = false
  emailStore.contentData.showSpam = false
  if (uiStore.isThreePane) return
  router.push({name: 'content', params: {mailbox: 'all-mail'}})
}


const statusFilter = ref<MailStatus | 'unread'>('all')
const statusOptions = computed(() => [
  {label: t('all'), value: 'all'},
  {label: t('unread'), value: 'unread'},
  {label: t('received'), value: 'receive'},
  {label: t('sent'), value: 'send'},
  {label: t('selectDeleted'), value: 'delete'},
  {label: t('noRecipientTitle'), value: 'noone'},
])

function onStatusChange(value: MailStatus | 'unread') {
  statusFilter.value = value
  sysEmailScroll.value?.refreshList()
}

// 顶栏搜索面板选了状态时同步到工具栏下拉
watch(() => allEmailStore.searchParams.status, status => {
  if (status) statusFilter.value = status
})

function getEmailList(emailId: number, size: number) {
  const search = allEmailStore.searchParams
  // accountId/status(unread) 是 fork 下钻与状态筛选字段，服务端 DTO 合并后去掉断言
  return allEmailList({
    emailId,
    size,
    accountId: scope.value?.accountId || 0,
    timeSort: params.timeSort,
    type: statusFilter.value,
    text: search.text,
    searchType: search.type,
    startDate: search.startDate,
    endDate: search.endDate,
  } as AllEmailListDto)
}

// 短时间多条推送合并成一次补拉。
function schedulePullLatest() {
  if (pullTimer) {
    window.clearTimeout(pullTimer)
  }
  pullTimer = window.setTimeout(() => {
    pullTimer = null
    void pullLatest()
  }, 150)
}

// 按当前列表最新 id 拉取之后的新邮件并插入。
async function pullLatest() {
  if (!scope.value) return
  const latestId = sysEmailScroll.value?.latestEmail?.emailId

  if (!latestId && latestId !== 0) {
    return
  }

  if (sysEmailScroll.value?.firstLoad) {
    return
  }

  const search = allEmailStore.searchParams
  if (search.text || search.startDate || search.endDate || (search.status && search.status !== 'all' && search.status !== 'receive')) {
    return
  }

  try {
    const curTimeSort = params.timeSort
    const curStatus = search.status
    const list = await allEmailLatest(latestId)

    if (list.length === 0) {
      return
    }

    if (params.timeSort !== curTimeSort || allEmailStore.searchParams.status !== curStatus) {
      return
    }

    const accountId = scope.value?.accountId || 0
    for (let email of list) {
      if (accountId && email.accountId !== accountId) continue
      sysEmailScroll.value?.addItem(email)
      await sleep(50)
    }

  } catch (e) {
    if (e && typeof e === 'object' && 'code' in e && (e.code === 401 || e.code === 403)) {
      settingStore.settings.autoRefresh = settingConst.autoRefresh.CLOSE;
      allEmailWs.sync();
    }
    console.error(e)
  }
}

</script>
<style>

@media (max-width: 767px) {
  .el-date-range-picker .el-picker-panel__body {
    min-width: auto;

  }

  .my-date-picker::after {
    content: "";
    position: absolute; /* 脱离文档流，不会撑开 */
    left: 0;
    right: 0;
    height: 20px;
    background: transparent; /* 方便看效果 */
  }

  .el-date-range-picker__content {
    width: 100%;
  }

  .el-date-range-picker {
    width: 300px;
  }

  .el-tooltip .el-picker_popper {
    padding-bottom: 200px;
  }

  .el-date-range-picker__content.is-left {
    border-right: 0;
  }
}



</style>
<style scoped lang="scss">
.email-list-box {
  height: 100%;
  width: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.scope-wrap {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
}

.scope-wrap.fill {
  flex: 1;
  min-height: 0;
}

.scope-wrap.fill :deep(.admin-scope) {
  flex: 1;
  min-height: 0;
}

.email-scroll-wrap {
  flex: 1;
  min-height: 0;
  min-width: 0;
  position: relative;
}

/* 选中用户：邮箱卡片列在左（260px，同个人区账号列），邮件列表在右 */
.email-list-box.with-accounts {
  flex-direction: row;
}

.email-list-box.with-accounts .scope-wrap {
  width: 260px;
  flex-shrink: 0;
}

.email-list-box.with-accounts .scope-wrap :deep(.admin-scope) {
  flex: 1;
  min-height: 0;
}

@media (max-width: 767px) {
  .email-list-box.with-accounts .scope-wrap {
    position: fixed;
    left: 0;
    top: 60px;
    bottom: 0;
    width: 78vw;
    max-width: 320px;
    z-index: 60;
    background: var(--el-bg-color);
    box-shadow: 2px 0 16px rgba(0, 0, 0, 0.18);
    display: flex;
    flex-direction: column;
  }
}


.clear-email {
  display: flex;
  flex-direction: column;
  gap: 15px;
}

.clear-button {
  display: flex;
  align-items: center;
  gap: 15px;

  .el-button {
    width: 100%;
  }
}

:deep(.el-date-editor.el-input__wrapper) {
  width: 303px;
}

.icon {
  cursor: pointer;
}
</style>
