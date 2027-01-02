<template>
  <emailScroll ref="scroll"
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
               :search-params="emailStore.searchParams"
               actionLeft="4px"
               @jump="jumpContent"
               @refresh-success="onRefreshSuccess"
  >
  </emailScroll>
</template>

<script setup lang="ts">
import { emailConst, timeSortConst } from '@entity-const'
import type {MailScroll} from '@/store/email'
import type {EmailRow} from '@/types/email'
import {useAccountStore} from "@/store/account";
import {useEmailStore} from "@/store/email";
import {useUiStore} from "@/store/ui";
import {useSidebarStore} from "@/store/sidebar";
import emailScroll from "@/components/email-scroll/index.vue"
import {emailList, emailDelete, emailMarkSpam} from "@/request/email";
import {useListHandlers, useMoveEmails} from "@/composables/useListHandlers";
import {defineOptions, onBeforeUnmount, onMounted, ref, watch} from "vue";
import {ElMessage} from "element-plus";
import {useI18n} from "vue-i18n";
import router from "@/router/index";
import { retryInboxWsNow } from "@/websocket/inbox-sync";

defineOptions({
  name: 'email'
})

const emailStore = useEmailStore();
const uiStore = useUiStore();
const accountStore = useAccountStore();
const sidebarStore = useSidebarStore();
const {t} = useI18n()
const scroll = ref<MailScroll | null>(null)

onMounted(() => {
  emailStore.emailScroll = scroll.value;
})
onBeforeUnmount(() => {
  emailStore.emailScroll = null
})

watch(() => accountStore.currentAccountId, () => {
  scroll.value?.refreshList();
})

watch(
  () => emailStore.searchParams,
  () => {
    scroll.value?.refreshList()
  },
  {deep: true}
)


function onRefreshSuccess() {
  retryInboxWsNow()
}

function jumpContent(email: EmailRow) {
  emailStore.contentData.email = { ...email }
  emailStore.contentData.delType = 'logic'
  emailStore.contentData.showUnread = true
  emailStore.contentData.showStar = true
  emailStore.contentData.showReply = true
  emailStore.contentData.showSpam = true
  if (uiStore.isThreePane) return
  router.push({name: 'content', params: {mailbox: 'inbox'}})
}

function markSpamEmails(emailIds: number[]) {
  return emailMarkSpam(emailIds).then(() => {
    ElMessage({
      message: t('markSpamSuccessMsg'),
      type: 'success',
      plain: true
    })
    emailStore.pushDeleteIds(Array.isArray(emailIds) ? emailIds : [emailIds]);
    // 标垃圾会改变垃圾箱未读数，「有未读时显示」的垃圾箱靠它决定显隐
    sidebarStore.refreshUnread()
  })
}

// 列表里的标已读 / 标为未读 / 星标切换：成功后刷新侧边栏未读数（与星标/垃圾箱视图共用）
const {handleListRead, handleListUnread, handleStarAdd, handleStarCancel} = useListHandlers()
const {moveEmails} = useMoveEmails()



function addStar(email: EmailRow) {
  emailStore.starScroll?.addItem(email)
}

function cancelStar(email: EmailRow) {
  emailStore.starScroll?.deleteEmail([email.emailId])
}

function getEmailList(emailId: number, size: number) {
  const accountId =  accountStore.currentAccountId;
  const allReceive = accountStore.currentAccount?.allReceive;
  return emailList({accountId, allReceive, emailId, timeSort: timeSortConst.DESC, size, type: emailConst.type.RECEIVE}, emailStore.searchParams).then(data => {
    if (!data.latestEmail) return data
    return {...data, latestEmail: {...data.latestEmail, reqAccountId: accountId, allReceive}}
  })
}

</script>
<style>
.icon {
  cursor: pointer;
}
</style>
