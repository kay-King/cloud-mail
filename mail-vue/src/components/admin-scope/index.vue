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
        <span class="scope-title">{{ $t('allUsers') }}</span>
        <el-input v-model="keyword" :placeholder="$t('searchUser')" clearable class="scope-search">
          <template #prefix>
            <Icon icon="fluent:search-20-regular" width="16" height="16"/>
          </template>
        </el-input>
        <slot name="actions"></slot>
      </div>
      <div class="scope-list">
        <div class="scope-row" @click="chooseAll">
          <span class="scope-avatar scope-avatar-all">
            <Icon icon="fluent:people-20-regular" width="20" height="20"/>
          </span>
          <div class="scope-row-body">
            <div class="scope-row-name">{{ allLabel }}</div>
            <div class="scope-row-meta">{{ $t('scopeAllUsers') }}</div>
          </div>
          <Icon icon="fluent:chevron-right-20-regular" width="18" height="18" class="scope-chevron"/>
        </div>
        <div class="scope-row" v-for="u in filteredUsers" :key="u.userId" @click="chooseUser(u)">
          <span class="scope-avatar" :style="{background: avatarColor(u.email)}">{{ avatarLetter(u.email) }}</span>
          <div class="scope-row-body">
            <div class="scope-row-name">
              {{ u.email }}
              <span v-if="u.isDel" class="scope-tag">{{ $t('userDeletedTag') }}</span>
            </div>
            <div class="scope-row-meta">
              {{ $t('mailboxUnit', {count: u.accountCount}) }} · {{ countText(u) }}
            </div>
          </div>
          <Icon icon="fluent:chevron-right-20-regular" width="18" height="18" class="scope-chevron"/>
        </div>
        <div v-if="!loadingUsers && filteredUsers.length === 0" class="scope-empty">{{ $t('noData') }}</div>
      </div>
    </template>

    <!-- 第二级：返回 + 用户 + 邮箱切换 -->
    <template v-else>
      <div class="scope-header scope-header-sub">
        <button class="scope-back" type="button" @click="backToUsers">
          <Icon icon="fluent:chevron-left-20-regular" width="18" height="18"/>
          <span>{{ $t('back') }}</span>
        </button>
        <span class="scope-title scope-title-sub">{{ selectedUser ? selectedUser.email : allLabel }}</span>
        <slot name="sub-actions"></slot>
      </div>
      <div class="scope-accounts" v-if="selectedUser" v-show="!uiStore.asideShow">
        <button v-for="a in accounts" :key="a.accountId" type="button"
                class="scope-chip" :class="{active: a.accountId === selectedAccountId}"
                @click="chooseAccount(a)">
          <span class="scope-chip-email">{{ a.email }}</span>
          <span class="scope-chip-count">{{ countType === 'attachment' ? a.attCount : a.emailCount }}</span>
          <span v-if="countType === 'email' && a.unreadCount > 0" class="scope-chip-unread">{{ a.unreadCount > 99 ? '99+' : a.unreadCount }}</span>
        </button>
        <span v-if="!loadingAccounts && accounts.length === 0" class="scope-accounts-empty">{{ $t('noData') }}</span>
      </div>
    </template>
  </div>
</template>

<script setup>
import {computed, onMounted, onUnmounted, ref, watch} from "vue";
import {useI18n} from "vue-i18n";
import {Icon} from "@iconify/vue";
import {adminUsers, adminAccounts} from "@/request/all-email.js";
import {useAdminScopeStore} from "@/store/admin-scope.js";
import {useUiStore} from "@/store/ui.js";

const props = defineProps({
  // 计数口径：email 显示邮件数，attachment 显示附件数
  countType: {type: String, default: 'email'},
  // 「全部」入口的文案（全部邮件 / 全部附件）
  allLabel: {type: String, default: ''},
})
const emit = defineEmits(['change'])
const {t} = useI18n()
const scopeStore = useAdminScopeStore()
const uiStore = useUiStore()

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

onMounted(async () => {
  try {
    users.value = await adminUsers()
  } finally {
    loadingUsers.value = false
  }
})

function countText(u) {
  return props.countType === 'attachment'
      ? t('attachmentUnit', {count: u.attCount})
      : t('emailUnit', {count: u.emailCount})
}

function avatarLetter(email) {
  return (email || '?').trim().charAt(0).toUpperCase()
}

function avatarColor(email) {
  let hash = 0
  for (const ch of (email || '')) hash = (hash * 31 + ch.charCodeAt(0)) % 360
  return `hsl(${hash} 55% 55%)`
}

function chooseAll() {
  selectedUser.value = null
  accounts.value = []
  selectedAccountId.value = 0
  level.value = 'scope'
  scopeStore.clear()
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
    // 同步到侧边栏：该用户的邮箱出现在左侧栏里，在那里也能切换
    scopeStore.setScope({user: u, accounts: accounts.value, accountId: selectedAccountId.value, countType: props.countType})
    emit('change', {user: u, accountId: selectedAccountId.value})
  }
}

function chooseAccount(a) {
  if (a.accountId === selectedAccountId.value) return
  selectedAccountId.value = a.accountId
  scopeStore.setAccountId(a.accountId)
  emit('change', {user: selectedUser.value, accountId: a.accountId})
}

// 侧边栏里切换邮箱时，胶囊选中态跟着走
watch(() => scopeStore.accountId, (id) => {
  if (selectedUser.value && id && id !== selectedAccountId.value) {
    selectedAccountId.value = id
  }
})

onUnmounted(() => scopeStore.clear())

function backToUsers() {
  level.value = 'users'
  selectedUser.value = null
  accounts.value = []
  selectedAccountId.value = 0
  scopeStore.clear()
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
  margin-left: auto;
}

.scope-list {
  overflow-y: auto;
  padding: 0 12px 16px;
}

.scope-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 8px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  cursor: pointer;
  border-radius: 8px;
}

.scope-row:hover {
  background: var(--el-fill-color-light);
}

.scope-avatar {
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 16px;
  font-weight: 600;
}

.scope-avatar-all {
  background: var(--el-color-primary);
}

/* 用户名与统计尽量一行：用户名占满剩余、统计靠右；放不下时统计自动折到第二行靠左 */
.scope-row-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: 12px;
  row-gap: 2px;
}

.scope-row-name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 15px;
  color: var(--el-text-color-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.scope-tag {
  font-size: 11px;
  color: var(--secondary-text-color);
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  padding: 0 4px;
  margin-left: 6px;
  vertical-align: 1px;
}

.scope-row-meta {
  flex: 0 0 auto;
  font-size: 13px;
  color: var(--secondary-text-color);
  white-space: nowrap;
}

.scope-chevron {
  flex-shrink: 0;
  color: var(--secondary-text-color);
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

.scope-accounts {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  scrollbar-width: none;
  padding: 2px 20px 10px;
}

.scope-accounts::-webkit-scrollbar {
  display: none;
}

.scope-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
  border: 1px solid var(--el-border-color);
  background: var(--el-bg-color);
  color: var(--el-text-color-regular);
  border-radius: 999px;
  padding: 6px 12px;
  font-size: 13px;
  cursor: pointer;
  max-width: 78vw;
}

.scope-chip:hover {
  border-color: var(--el-color-primary);
}

.scope-chip.active {
  background: var(--el-color-primary);
  border-color: var(--el-color-primary);
  color: #fff;
}

.scope-chip-email {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.scope-chip-count {
  font-size: 12px;
  opacity: 0.75;
}

.scope-chip-unread {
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
  padding: 6px 0;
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

  .scope-list {
    padding: 0 4px 16px;
  }

  .scope-accounts {
    padding: 2px 12px 10px;
  }
}
</style>
