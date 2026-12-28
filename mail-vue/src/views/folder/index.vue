<template>
  <emailScroll ref="scroll"
               type="folder"
               :current-folder-id="folderId"
               :cancel-success="cancelStar"
               :star-success="addStar"
               :getEmailList="getEmailList"
               :emailDelete="emailDelete"
               :email-spam="markSpamEmails"
               :email-move="moveEmails"
               :star-add="handleStarAdd"
               :star-cancel="handleStarCancel"
               :email-read="handleListRead"
               :email-unread="handleListUnread"
               :show-unread="true"
               :search-params="search.searchParams"
               actionLeft="4px"
               @jump="jumpContent"
               @refresh-success="onRefreshSuccess"
  >
  </emailScroll>
</template>

<script setup>
import {useAccountStore} from "@/store/account.js";
import {useEmailStore} from "@/store/email.js";
import {useUiStore} from "@/store/ui.js";
import {useSidebarStore} from "@/store/sidebar.js";
import {useFolderStore} from "@/store/folder.js";
import emailScroll from "@/components/email-scroll/index.vue"
import {emailList, emailDelete, emailMarkSpam} from "@/request/email.js";
import {useListHandlers, useMoveEmails} from "@/composables/useListHandlers.js";
import {defineOptions, onMounted, ref, watch, computed} from "vue";
import {ElMessage} from "element-plus";
import {useI18n} from "vue-i18n";
import router from "@/router/index.js";
import {useRoute} from "vue-router";
import { retryInboxWsNow } from "@/websocket/inbox-sync.js";

defineOptions({
  name: 'folder'
})

const emailStore = useEmailStore();
const uiStore = useUiStore();
const accountStore = useAccountStore();
const sidebarStore = useSidebarStore();
const folderStore = useFolderStore();
const {t} = useI18n()
const route = useRoute()
const scroll = ref({})

// 当前文件夹 id（路由参数）：同一组件在不同文件夹之间复用，靠 watch 刷新
const folderId = computed(() => Number(route.params.id) || 0)
const search = computed(() => emailStore.mailboxSearch('folder:' + folderId.value))

onMounted(() => {
  emailStore.folderScroll = scroll;
})


watch(() => accountStore.currentAccountId, () => {
  scroll.value.refreshList();
})

// 切到另一个文件夹时重拉（组件复用，不靠挂载）
watch(folderId, () => {
  scroll.value.refreshList();
})

watch(
  () => search.value.searchParams,
  () => {
    scroll.value.refreshList()
  },
  {deep: true}
)


function onRefreshSuccess() {
  retryInboxWsNow()
}

function jumpContent(email) {
  emailStore.contentData.email = emailStore.toContentEmail(email)
  emailStore.contentData.delType = 'logic'
  emailStore.contentData.showUnread = true
  emailStore.contentData.showStar = true
  emailStore.contentData.showReply = true
  emailStore.contentData.showSpam = true
  if (uiStore.isThreePane) return
  router.push({name: 'content', params: {mailbox: 'folder'}})
}

function markSpamEmails(emailIds) {
  return emailMarkSpam(emailIds).then(() => {
    ElMessage({
      message: t('markSpamSuccessMsg'),
      type: 'success',
      plain: true
    })
    emailStore.pushDeleteIds(Array.isArray(emailIds) ? emailIds : [emailIds]);
    sidebarStore.refreshUnread()
  })
}

// 列表里的标已读 / 标为未读 / 星标切换：成功后刷新侧边栏未读数（与收件箱视图共用）
const {handleListRead, handleListUnread, handleStarAdd, handleStarCancel} = useListHandlers()
const {moveEmails} = useMoveEmails()


function addStar(email) {
  emailStore.starScroll?.addItem(email)
}

function cancelStar(email) {
  emailStore.starScroll?.deleteEmail([email.emailId])
}

function getEmailList(emailId, size) {
  const accountId =  accountStore.currentAccountId;
  const allReceive = accountStore.currentAccount.allReceive;
  return emailStore.fetchList(full =>
    emailList(accountId, allReceive, emailId, 0, size, 0, full, search.value.searchParams, 0, 0, folderId.value)
  ).then(data => {
    data.latestEmail.reqAccountId = accountId;
    data.latestEmail.allReceive = allReceive;
    return data;
  })
}

</script>
<style>
.icon {
  cursor: pointer;
}
</style>
