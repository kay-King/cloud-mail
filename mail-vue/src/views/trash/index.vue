<template>
  <emailScroll type="trash" ref="scroll"
               :show-star="false"
               :getEmailList="getEmailList"
               :emailDelete="emailPhysicsDelete"
               :emailRestore="restoreEmails"
               :email-move="restoreEmails"
               :show-unread="false"
               :search-params="search.searchParams"
               actionLeft="4px"
               @jump="jumpContent"
  >
    <template #first>
      <button class="toolbar-btn"
              @click="handleRestoreSelected">
        <Icon icon="fluent:arrow-undo-20-regular" width="16" height="16"/>
        <span>{{ $t('restore') }}</span>
      </button>
    </template>
    <!-- 顶栏窄了恢复按钮被收进 ⋮ 时的菜单项（跟顶栏按钮同一个操作） -->
    <template #overflow>
      <el-dropdown-item @click="handleRestoreSelected">
        <div class="right-dropdown-item more-menu-item">
          <Icon icon="fluent:arrow-undo-20-regular" width="16" height="16"/>
          <span>{{ $t('restore') }}</span>
        </div>
      </el-dropdown-item>
    </template>
  </emailScroll>
</template>

<script setup lang="ts">
import type {MailScroll} from '@/store/email'
import type {EmailRow} from '@/types/email'
import {useAccountStore} from "@/store/account";
import {useEmailStore} from "@/store/email";
import {useUiStore} from "@/store/ui";
import {useSidebarStore} from "@/store/sidebar";
import {useFolderStore} from "@/store/folder";
import emailScroll from "@/components/email-scroll/index.vue"
import {Icon} from "@iconify/vue";
import {emailList, emailPhysicsDelete, emailRestore} from "@/request/email";
import {useSelectedIds} from "@/composables/useListHandlers";
import {defineOptions, onBeforeUnmount, onMounted, ref, watch} from "vue";
import router from "@/router/index";
import {ElMessage} from "element-plus";
import {useI18n} from "vue-i18n";

defineOptions({
  name: 'trash'
})

const {t} = useI18n()
const emailStore = useEmailStore();
const uiStore = useUiStore();
const accountStore = useAccountStore();
const sidebarStore = useSidebarStore();
const folderStore = useFolderStore();
const scroll = ref<MailScroll | null>(null)
const search = emailStore.mailboxSearch('trash')

const selectedIds = useSelectedIds(scroll)

onMounted(() => {
  emailStore.trashScroll = scroll.value;
})
onBeforeUnmount(() => {
  emailStore.trashScroll = null
})

watch(() => accountStore.currentAccountId, () => {
  scroll.value?.refreshList();
})

watch(
  () => search.searchParams,
  () => {
    scroll.value?.refreshList()
  },
  {deep: true}
)

function jumpContent(email: EmailRow) {
  emailStore.contentData.email = { ...email }
  emailStore.contentData.delType = 'trash'
  emailStore.contentData.showUnread = false
  emailStore.contentData.showStar = false
  emailStore.contentData.showReply = false
  emailStore.contentData.showSpam = false
  if (uiStore.isThreePane) return
  router.push({name: 'content', params: {mailbox: 'trash'}})
}

function getEmailList(emailId: number, size: number, createTime?: string) {
  const accountId = accountStore.currentAccountId;
  const allReceive = accountStore.currentAccount?.allReceive;
  // fork 回收站按当前账号查（收发都查）；上游 folder:'trash' + createTime 游标
  return emailList({folder: 'trash', accountId, allReceive, emailId, size, createTime}, search.searchParams).then(data => {
    if (!data.latestEmail) return data
    return {...data, latestEmail: {...data.latestEmail, reqAccountId: accountId, allReceive}}
  })
}

// 恢复：不传 folderId → 回原文件夹；传了 → 恢复到指定文件夹（emailMove 复用同一函数，
// 工具栏「恢复到」下拉与右键菜单都走这里）；恢复后文件夹未读数也要刷新
function restoreEmails(emailIds: number[], folderId?: number) {
  return emailRestore(emailIds, folderId).then(() => {
    ElMessage({
      message: t('restoreSuccessMsg'),
      type: 'success',
      plain: true
    })
    emailStore.pushDeleteIds(Array.isArray(emailIds) ? emailIds : [emailIds]);
    folderStore.refresh()
    sidebarStore.refreshUnread()
  })
}

function handleRestoreSelected() {
  const emailIds = selectedIds.value
  if (emailIds.length === 0) {
    ElMessage({message: t('noSelectedEmail'), type: 'warning', plain: true})
    return
  }
  restoreEmails(emailIds)
}

</script>
<style>
.icon {
  cursor: pointer;
}
</style>
