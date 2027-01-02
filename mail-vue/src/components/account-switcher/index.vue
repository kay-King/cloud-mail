<template>
  <div class="account-switcher">
    <div
      v-for="account in accounts"
      :key="account.email"
      class="account-row"
      :class="{ 'is-current': account.email === currentEmail }"
      @click="onSwitch(account)"
    >
      <div class="account-avatar">{{ account.email[0]?.toUpperCase() || '' }}</div>
      <div class="account-info">
        <div class="account-email" :title="account.email">{{ account.email }}</div>
        <div v-if="account.name && account.name !== account.email" class="account-name">{{ account.name }}</div>
      </div>
      <el-tag v-if="account.email === currentEmail" size="small" class="account-current-tag">{{
        $t('currentAccount')
      }}</el-tag>
      <el-button
        class="account-logout"
        link
        size="small"
        :aria-label="$t('logOut')"
        @click.stop="onLogout(account)"
      >{{ $t('logOut') }}</el-button>
    </div>
    <div class="account-row account-add" @click="onAdd">
      <div class="account-avatar account-add-avatar">+</div>
      <div class="account-info">{{ $t('addSwitchAccount') }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {onMounted, ref} from 'vue'
import router from '@/router'
import {useUserStore} from '@/store/user.js'
import {
  getCurrentAccountEmail,
  getSavedAccounts,
  logoutSavedAccount,
  setAddingAccount,
  switchAccount,
  type SavedAccount,
} from '@/utils/saved-accounts'

const userStore = useUserStore()
const accounts = ref<SavedAccount[]>([])
const currentEmail = ref('')

function refresh() {
  accounts.value = getSavedAccounts()
  currentEmail.value = getCurrentAccountEmail() || userStore.user?.email || ''
}

function onSwitch(account: SavedAccount) {
  if (account.email === currentEmail.value) return
  switchAccount(account.email)
}

async function onLogout(account: SavedAccount) {
  const wasCurrent = await logoutSavedAccount(account.email)
  if (wasCurrent) {
    router.replace('/login')
  } else {
    refresh()
  }
}

function onAdd() {
  setAddingAccount(true)
  router.replace('/login')
}

onMounted(refresh)
</script>

<style lang="scss" scoped>
.account-switcher {
  display: grid;
  gap: 2px;
  font-size: 14px;
}

.account-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 6px;
  cursor: pointer;
  min-width: 0;

  &:hover {
    background: var(--base-fill);
  }

  &.is-current {
    cursor: default;
  }
}

.account-avatar {
  flex-shrink: 0;
  height: 32px;
  width: 32px;
  display: flex;
  justify-content: center;
  align-items: center;
  border-radius: 8px;
  border: 1px solid var(--dark-border);
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);
  font-size: 15px;
}

.account-add-avatar {
  border-style: dashed;
  color: var(--regular-text-color);
}

.account-info {
  flex: 1;
  min-width: 0;
  text-align: left;
}

.account-email {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.account-name {
  font-size: 12px;
  color: var(--regular-text-color);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.account-current-tag {
  flex-shrink: 0;
}

.account-logout {
  flex-shrink: 0;
  padding: 0 2px;
  color: var(--regular-text-color);
}

.account-add {
  color: var(--el-text-color-primary);
}
</style>
