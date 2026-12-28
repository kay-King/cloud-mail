<template>
  <div class="email-list-box" :class="{'with-accounts': scope?.user}">
    <div class="scope-wrap" :class="{fill: !scope}">
      <admin-scope count-type="email" :all-label="$t('allMail')" @change="onScopeChange">
        <template #actions>
          <button class="toolbar-btn" @click="openBathDelete">
            <Icon icon="fluent:broom-20-regular" width="16" height="16"/>
            <span>{{ $t('clearEmail') }}</span>
          </button>
        </template>
      </admin-scope>
    </div>
    <div class="email-scroll-wrap" v-if="scope">
    <emailScroll ref="sysEmailScroll"
                 :get-emailList="getEmailList"
                 :email-delete="allEmailDelete"
                 :email-move="moveEmails"
                 :star-add="starAdd"
                 :star-cancel="starCancel"
                 :show-star="false"
                 :show-unread="true"
                 show-user-info
                 show-status
                 actionLeft="4px"
                 :show-account-icon="false"
                 :time-sort="params.timeSort"
                 :item-height="65"
                 @jump="jumpContent"
                 @refresh-success="onRefreshSuccess"
                 @right-search="rightSearch"
                 :search-params="allEmailStore.searchParams"
                 :type="'all-email'"

    >
      <template #first>
        <button class="toolbar-btn" @click="openBathDelete">
          <Icon icon="fluent:broom-20-regular" width="16" height="16"/>
          <span>{{ $t('clearEmail') }}</span>
        </button>
      </template>
      <!-- 顶栏窄了邮件清除被收进 ⋮ 时的菜单项（跟顶栏按钮同一个操作） -->
      <template #overflow>
        <el-dropdown-item @click="openBathDelete">
          <div class="right-dropdown-item more-menu-item">
            <Icon icon="fluent:broom-20-regular" width="16" height="16"/>
            <span>{{ $t('clearEmail') }}</span>
          </div>
        </el-dropdown-item>
      </template>
    </emailScroll>
    </div>
    <clear-dialog v-model="showBathDelete" :title="$t('clearEmail')" :fields="clearFields"
                  :notify-enabled="isAdminDelNotifyEnabled()" :loading="clearLoading"
                  @confirm="batchDelete"/>
  </div>
</template>

<script setup>
import {trimMailSearch} from '@/utils/mail-search.js'
import {starAdd, starCancel} from "@/request/star.js";
import emailScroll from "@/components/email-scroll/index.vue"
import adminScope from "@/components/admin-scope/index.vue"
import clearDialog from "@/components/clear-dialog/index.vue"
import {computed, defineOptions, reactive, ref, watch, onMounted, onBeforeUnmount, nextTick} from "vue";
import {useAllEmailStore} from "@/store/all-email.js";
import {useEmailStore} from "@/store/email.js";
import {useMoveEmails} from "@/composables/useListHandlers.js";
import {useUiStore} from "@/store/ui.js";
import {
  allEmailList,
  allEmailDelete,
  allEmailBatchDelete,
  allEmailLatest
} from "@/request/all-email.js";
import {Icon} from "@iconify/vue";
import router from "@/router/index.js";
import {useI18n} from 'vue-i18n';
import {toUtc} from "@/utils/day.js";
import {sleep} from "@/utils/time-utils.js";
import {isAdminDelNotifyEnabled} from "@/utils/admin-notify.js";
import {useSettingStore} from "@/store/setting.js";
import {allEmailWs, isAutoRefreshEnabled} from "@/websocket/client.js";
import { applyRemoteOp } from "@/websocket/remote-op.js";

const {moveEmails} = useMoveEmails()

defineOptions({
  name: 'all-email'
})

const {t} = useI18n();
const emailStore = useEmailStore();
const uiStore = useUiStore();
const allEmailStore = useAllEmailStore();
const settingStore = useSettingStore();
const sysEmailScroll = ref({})
const showBathDelete = ref(false)
const clearLoading = ref(false)
let pullTimer = null

onMounted(() => {
  emailStore.allEmailScroll = sysEmailScroll;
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

function onWsMessage(event) {
  // 远端操作事件（任一设备上删/标已读/星标等）：直接应用到各列表；
  // 发信时补拉（发件份是新行，增量拉进来）
  if (event?.type === 'mail_op') {
    applyRemoteOp(event, { pullLatest: () => schedulePullLatest() });
    return;
  }
  schedulePullLatest()
}

const params = reactive({
  timeSort: 0,
})

// 下钻范围：null = 还在用户列表；{user, accountId} = 选中用户/邮箱（accountId 0 = 全部）
const scope = ref(null)

function onScopeChange(next) {
  const wasMounted = !!scope.value
  scope.value = next
  if (next && wasMounted) {
    // 列表已挂载时切换邮箱：刷新成新邮箱的邮件（首次挂载时列表自己加载）
    nextTick(() => sysEmailScroll.value.refreshList?.())
  }
}


const clearFields = computed(() => [
  {label: t('sender'), value: 'sendName'},
  {label: t('subject'), value: 'subject'},
  {label: t('sendEmailAddress'), value: 'sendEmail'},
  {label: t('toEmail'), value: 'toEmail'},
])

watch(
  () => allEmailStore.searchParams,
  () => {
    sysEmailScroll.value.refreshList?.()
  },
  {deep: true}
)

function openBathDelete() {
  showBathDelete.value = true
}

function batchDelete({field, text, type, startTime, endTime, notify, reason}) {
  if (clearLoading.value) return
  ElMessageBox.confirm(
      t('delAllConfirm'),
      {
        confirmButtonText: t('confirm'),
        cancelButtonText: t('cancel'),
        type: 'warning',
      }
  ).then(() => {
    clearLoading.value = true
    const params = {sendName: '', subject: '', sendEmail: '', toEmail: '',
      startTime, endTime, type, notify: notify ? 1 : 0, reason}
    if (text) params[field] = text
    allEmailBatchDelete(params).then(() => {
      ElMessage({
        message: t('clearSuccess'),
        type: "success",
        plain: true
      })
      showBathDelete.value = false
      sysEmailScroll.value.refreshList();
    }).finally(() => {
      clearLoading.value = false
    })
  })
}

function rightSearch(type, value) {
  const typeMap = {name: 'sender', user: 'user', account: 'account', subject: 'subject'}
  allEmailStore.setSearchParams({
    text: trimMailSearch(value),
    type: typeMap[type] || 'subject',
    startDate: '',
    endDate: '',
  })
}

function jumpContent(email) {
  emailStore.contentData.email = { ...email }
  emailStore.contentData.delType = 'physics'
  emailStore.contentData.showStar = false
  emailStore.contentData.showReply = false
  emailStore.contentData.showSpam = false
  if (uiStore.isThreePane) return
  router.push({name: 'content', params: {mailbox: 'all-mail'}})
}


function getEmailList(emailId, size) {
  const search = allEmailStore.searchParams
  return allEmailList({
    emailId,
    size,
    accountId: scope.value?.accountId || 0,
    timeSort: params.timeSort,
    type: search.status || 'all',
    text: search.text,
    searchType: search.type,
    startDate: search.startDate,
    endDate: search.endDate,
  })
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
  const latestId = sysEmailScroll.value.latestEmail?.emailId

  if (!latestId && latestId !== 0) {
    return
  }

  if (sysEmailScroll.value.firstLoad) {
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
      sysEmailScroll.value.addItem(email)
      await sleep(50)
    }

  } catch (e) {
    if (e.code === 401 || e.code === 403) {
      settingStore.settings.autoRefresh = 1;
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
  .email-list-box.with-accounts {
    flex-direction: column;
  }

  .email-list-box.with-accounts .scope-wrap {
    width: auto;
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
