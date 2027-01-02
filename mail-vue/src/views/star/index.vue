<template>
  <emailScroll type="star" ref="scroll"
               :allow-star="false"
               :cancel-success="cancelStar"
               :getEmailList="getEmailList"
               :emailDelete="emailDelete"
               :email-read="handleListRead"
               :email-unread="handleListUnread"
               :show-unread="true"
               :star-add="handleStarAdd"
               :star-cancel="handleStarCancel"
               @jump="jumpContent"
               actionLeft="6px"
               :show-account-icon="false"
               :search-params="search.searchParams"
  />
</template>

<script setup lang="ts">
import type {MailScroll} from '@/store/email'
import type {EmailRow} from '@/types/email'
import emailScroll from "@/components/email-scroll/index.vue"
import {emailDelete} from "@/request/email";
import {starList} from "@/request/star";
import {useListHandlers} from "@/composables/useListHandlers";
import {useEmailStore} from "@/store/email";
import {useUiStore} from "@/store/ui";
import {defineOptions, onBeforeUnmount, onMounted, ref, watch} from "vue";
import router from "@/router/index";

defineOptions({
  name: 'star'
})

const scroll = ref<MailScroll | null>(null)
const emailStore = useEmailStore();
const uiStore = useUiStore();
const search = emailStore.mailboxSearch('star')
watch(() => search.searchParams, () => scroll.value?.refreshList(), {deep: true})

// 列表里的标已读 / 标为未读 / 星标切换：成功后刷新侧边栏未读数（与收件箱/垃圾箱视图共用）
const {handleListRead, handleListUnread, handleStarAdd, handleStarCancel} = useListHandlers()

function jumpContent(email: EmailRow) {
  emailStore.contentData.email = { ...email }
  emailStore.contentData.delType = 'logic'
  // 星标邮件也要点开即标已读（原来没设，点开不标已读，「有未读时显示」的星标读完也不消失）
  emailStore.contentData.showUnread = true
  emailStore.contentData.showStar = true
  emailStore.contentData.showReply = true
  emailStore.contentData.showSpam = false
  if (uiStore.isThreePane) return
  router.push({name: 'content', params: {mailbox: 'starred'}})
}

function getEmailList(emailId: number, size: number) {
  return starList(emailId, size, search.searchParams)
}

function cancelStar(email: EmailRow) {
  emailStore.cancelStarEmailId = email.emailId
  scroll.value?.deleteEmail([email.emailId])
}

onMounted(() => {
  emailStore.starScroll = scroll.value
})
onBeforeUnmount(() => {
  emailStore.starScroll = null
})

</script>
