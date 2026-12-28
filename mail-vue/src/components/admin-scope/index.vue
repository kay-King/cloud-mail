<!-- 管理区下钻选择器（全部邮件 / 全部附件共用）：
     进来先是用户列表，点某个用户后显示他的邮箱，切换邮箱看该邮箱下的内容；
     列表顶部有「全部」入口，回到全站混排的旧视图。
     用法：<admin-scope count-type="email|attachment" :all-label="$t('allMail')" @change="onScopeChange"/>
     change 事件：null = 回到用户列表（父页面隐藏内容）；{user, accountId} = 选中范围，
     user 为 null 且 accountId 为 0 表示全部。 -->
<template>
  <div class="admin-scope">
    <!-- 第一级：用户列表 -->
    <template v-if="level === 'users'">
      <div class="scope-header">
        <el-input v-model="keyword" :placeholder="$t('searchUser')" clearable class="scope-search">
          <template #prefix>
            <Icon icon="fluent:search-20-regular" width="16" height="16"/>
          </template>
        </el-input>
        <slot name="actions"></slot>
      </div>
      <div class="scope-table-wrap">
        <el-table :data="tableRows" v-loading="loadingUsers" style="width: 100%" @row-click="onRowClick" class="scope-table">
          <el-table-column :label="$t('tabEmailAddress')" min-width="220" show-overflow-tooltip>
            <template #default="{row}">
              <span v-if="row.all" class="scope-all-name">{{ allLabel }}</span>
              <span v-else>{{ row.email }}</span>
            </template>
          </el-table-column>
          <template v-if="countType === 'email'">
            <el-table-column :label="$t('tabReceived')" prop="receiveCount" align="center" width="110" sortable/>
            <el-table-column :label="$t('tabSent')" prop="sendCount" align="center" width="110" sortable/>
          </template>
          <el-table-column v-else :label="$t('tabAttachments')" prop="attCount" align="center" width="110" sortable/>
          <el-table-column :label="$t('tabMailboxes')" prop="accountCount" align="center" width="110" sortable/>
          <template v-if="countType === 'email'">
            <el-table-column :label="$t('tabUnread')" prop="unreadCount" align="center" width="110" sortable>
              <template #default="{row}">
                <span :class="{'scope-unread': row.unreadCount > 0}">{{ row.unreadCount }}</span>
              </template>
            </el-table-column>
            <el-table-column :label="$t('tabLastEmail')" prop="lastEmailTime" min-width="150" sortable>
              <template #default="{row}">{{ formatTime(row.lastEmailTime) }}</template>
            </el-table-column>
          </template>
          <template v-else>
            <el-table-column :label="$t('tabAttSize')" prop="attTotalSize" align="center" width="130" sortable>
              <template #default="{row}">{{ formatBytes(row.attTotalSize) }}</template>
            </el-table-column>
            <el-table-column :label="$t('tabLastAtt')" prop="lastAttTime" min-width="150" sortable>
              <template #default="{row}">{{ formatTime(row.lastAttTime) }}</template>
            </el-table-column>
          </template>
          <el-table-column width="44">
            <template #default>
              <Icon icon="fluent:chevron-right-20-regular" width="18" height="18" class="scope-chevron"/>
            </template>
          </el-table-column>
        </el-table>
        <div v-if="!loadingUsers && filteredUsers.length === 0" class="scope-empty">{{ $t('noData') }}</div>
      </div>
    </template>

    <!-- 第二级选了用户：邮箱卡片列（照个人区收件箱的账号卡片列，260px 宽，
         父页面把内容排在它右边）；手机上卡片横排滑动 -->
    <template v-else-if="selectedUser">
      <div class="account-column" :class="{collapsed}">
        <div class="account-head">
          <button class="scope-back" type="button" @click="backToUsers" :title="$t('back')">
            <Icon icon="fluent:chevron-left-20-regular" width="18" height="18"/>
            <span v-if="!collapsed">{{ $t('back') }}</span>
          </button>
          <span v-if="!collapsed" class="account-head-user" :title="selectedUser.email">{{ selectedUser.email }}</span>
          <button class="scope-fold" type="button" @click="toggleCollapsed"
                  :title="collapsed ? $t('expand') : $t('collapse')">
            <Icon :icon="collapsed ? 'fluent:panel-left-expand-20-regular' : 'fluent:panel-left-contract-20-regular'"
                  width="18" height="18"/>
          </button>
        </div>
        <div class="account-cards" v-if="!collapsed">
          <el-card class="account-item" :class="{'account-item-choose': a.accountId === selectedAccountId}"
                   v-for="a in accounts" :key="a.accountId" @click="chooseAccount(a)">
            <div class="account-email">{{ a.email }}</div>
            <div class="account-opt">
              <span class="account-opt-left">
                <Icon icon="eva:email-fill" width="22" height="22" color="#fccb1a"/>
                <span class="account-count">{{ countType === 'attachment' ? $t('attachmentUnit', {count: a.attCount}) : $t('emailUnit', {count: a.emailCount}) }}</span>
              </span>
              <span v-if="countType === 'email' && a.unreadCount > 0" class="account-unread">{{ a.unreadCount > 99 ? '99+' : a.unreadCount }}</span>
            </div>
          </el-card>
          <div v-if="!loadingAccounts && accounts.length === 0" class="scope-accounts-empty">{{ $t('noData') }}</div>
        </div>
      </div>
    </template>

    <!-- 第二级选了全部：只有返回头，内容全宽 -->
    <template v-else>
      <div class="scope-header scope-header-sub">
        <button class="scope-back" type="button" @click="backToUsers">
          <Icon icon="fluent:chevron-left-20-regular" width="18" height="18"/>
          <span>{{ $t('back') }}</span>
        </button>
        <span class="scope-title scope-title-sub">{{ allLabel }}</span>
        <slot name="sub-actions"></slot>
      </div>
    </template>
  </div>
</template>

<script setup>
import {computed, onMounted, ref} from "vue";
import {useI18n} from "vue-i18n";
import {Icon} from "@iconify/vue";
import {adminUsers, adminAccounts} from "@/request/all-email.js";
import {formatBytes} from "@/utils/file-utils.js";
import {tzDayjs} from "@/utils/day.js";

const props = defineProps({
  // 计数口径：email 显示邮件数，attachment 显示附件数
  countType: {type: String, default: 'email'},
  // 「全部」入口的文案（全部邮件 / 全部附件）
  allLabel: {type: String, default: ''},
})
const emit = defineEmits(['change', 'collapse-change'])
const {t} = useI18n()

const level = ref('users')
const users = ref([])
const keyword = ref('')
const loadingUsers = ref(true)
const loadingAccounts = ref(false)
const selectedUser = ref(null)
const accounts = ref([])
const selectedAccountId = ref(0)

const filteredUsers = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  if (!kw) return users.value
  return users.value.filter(u => u.email.toLowerCase().includes(kw))
})

// 表格第一行固定是「全部」入口（带全站汇总），下面是用户
const tableRows = computed(() => {
  if (loadingUsers.value) return []
  const sum = key => users.value.reduce((n, u) => n + (u[key] || 0), 0)
  const maxTime = key => users.value.reduce((m, u) => (u[key] && (!m || u[key] > m) ? u[key] : m), null)
  return [{
    all: true,
    receiveCount: sum('receiveCount'),
    sendCount: sum('sendCount'),
    attCount: sum('attCount'),
    accountCount: sum('accountCount'),
    unreadCount: sum('unreadCount'),
    attTotalSize: sum('attTotalSize'),
    lastEmailTime: maxTime('lastEmailTime'),
    lastAttTime: maxTime('lastAttTime'),
  }, ...filteredUsers.value]
})

function formatTime(time) {
  return time ? tzDayjs(time).format('YYYY-MM-DD HH:mm') : '-'
}

function onRowClick(row) {
  if (row.all) chooseAll()
  else chooseUser(row)
}

onMounted(async () => {
  try {
    users.value = await adminUsers()
  } finally {
    loadingUsers.value = false
  }
})

function chooseAll() {
  selectedUser.value = null
  accounts.value = []
  selectedAccountId.value = 0
  level.value = 'scope'
  emit('change', {user: null, accountId: 0})
}

async function chooseUser(u) {
  selectedUser.value = u
  accounts.value = []
  selectedAccountId.value = 0
  level.value = 'scope'
  loadingAccounts.value = true
  try {
    accounts.value = await adminAccounts(u.userId)
  } finally {
    loadingAccounts.value = false
  }
  // 默认进主邮箱（后端已把主邮箱排最前）；用户可能在加载期间返回列表，过期结果不发
  if (level.value === 'scope' && selectedUser.value?.userId === u.userId && accounts.value.length > 0) {
    selectedAccountId.value = accounts.value[0].accountId
    emit('change', {user: u, accountId: selectedAccountId.value})
  }
}

function chooseAccount(a) {
  if (a.accountId === selectedAccountId.value) return
  selectedAccountId.value = a.accountId
  emit('change', {user: selectedUser.value, accountId: a.accountId})
}

// 外部直接进全部层级（顶栏搜索时用）
const collapsed = ref(localStorage.getItem('adminScopeCollapsed') === '1')

function toggleCollapsed() {
  collapsed.value = !collapsed.value
  localStorage.setItem('adminScopeCollapsed', collapsed.value ? '1' : '0')
  emit('collapse-change', collapsed.value)
}

onMounted(() => emit('collapse-change', collapsed.value))

defineExpose({enterAll: chooseAll})

function backToUsers() {
  level.value = 'users'
  selectedUser.value = null
  accounts.value = []
  selectedAccountId.value = 0
  emit('change', null)
}
</script>

<style scoped>
.admin-scope {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.scope-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 20px 10px;
}

.scope-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--el-text-color-primary);
  white-space: nowrap;
}

.scope-search {
  width: 260px;
}

.scope-table-wrap {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 20px 16px;
}

.scope-table :deep(.el-table__row) {
  cursor: pointer;
}

.scope-all-name {
  color: var(--el-text-color-regular);
}

/* 表头黑字加粗，行内文字保持灰色，形成层级 */
.scope-table :deep(th.el-table__cell) {
  color: var(--el-text-color-primary);
  font-weight: 600;
}

.scope-table :deep(th.el-table__cell .cell) {
  position: relative;
}

.scope-table :deep(th.el-table__cell .caret-wrapper) {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  margin-left: 3px;
}

.scope-unread {
  color: var(--el-color-danger);
  font-weight: 600;
}

.scope-empty {
  text-align: center;
  color: var(--secondary-text-color);
  padding: 60px 0;
  font-size: 14px;
}

.scope-header-sub {
  padding-bottom: 6px;
}

.scope-back {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  border: 0;
  background: transparent;
  cursor: pointer;
  font-size: 14px;
  color: var(--el-color-primary);
  padding: 4px 6px 4px 0;
  flex-shrink: 0;
}

.scope-title-sub {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 邮箱卡片列：照个人区账号列（layout/account）的尺寸与卡片样式 */
.account-column {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  border-right: 1px solid var(--el-border-color);
  background-color: var(--el-bg-color);
}

.account-head {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 43px;
  flex-shrink: 0;
  box-shadow: var(--header-actions-border);
  padding: 0 10px;
}

.account-head-user {
  flex: 1;
  min-width: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--el-text-color-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-cards {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-top: 10px;
}

.account-item {
  background-color: var(--el-bg-color);
  border-radius: 8px;
  padding: 10px;
  margin-bottom: 11px;
  margin-left: 10px;
  margin-right: 10px;
  cursor: pointer;
}

.account-item :deep(.el-card__body) {
  padding: 0;
}

.account-item-choose {
  background: var(--choose-account-background);
}

.account-email {
  font-weight: 400;
  font-size: 15px;
  margin-bottom: 20px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.account-opt {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--secondary-text-color);
}

.account-opt-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.account-unread {
  font-size: 11px;
  line-height: 1;
  background: var(--el-color-danger);
  color: #fff;
  border-radius: 999px;
  padding: 2px 6px;
}

.scope-accounts-empty {
  font-size: 13px;
  color: var(--secondary-text-color);
  padding: 6px 10px;
}

@media (max-width: 767px) {
  .scope-header {
    flex-wrap: wrap;
    padding: 12px 12px 8px;
  }

  .scope-search {
    flex: 1 1 100%;
    width: auto;
    order: 3;
  }

  .scope-table-wrap {
    padding: 0 8px 16px;
  }

  /* 手机：卡片列变横排滑动，内容在下面 */
  .account-column {
    height: auto;
    border-right: 0;
    border-bottom: 1px solid var(--el-border-color);
  }

  .account-head {
    height: 38px;
  }

  .account-cards {
    display: flex;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    padding: 10px 2px 2px;
  }

  .account-cards::-webkit-scrollbar {
    display: none;
  }

  .account-item {
    flex: 0 0 210px;
    margin-left: 8px;
    margin-right: 0;
  }
}

.scope-fold {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--el-text-color-regular);
  cursor: pointer;
  border-radius: 6px;
  flex-shrink: 0;
}

.scope-fold:hover {
  background: var(--el-fill-color-light);
}

.account-column.collapsed .account-head {
  flex-direction: column;
  height: auto;
  padding: 8px 0;
  gap: 4px;
}
</style>
