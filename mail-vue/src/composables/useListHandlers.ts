// 邮件列表视图共用的行处理函数：收件箱 / 星标 / 垃圾箱三处原来逐字重复，抽到这里。
import {computed, type Ref} from "vue";
import type { MailScroll } from "@/store/email";
import {ElMessage} from "element-plus";
import {useI18n} from "vue-i18n";
import {useSidebarStore} from "@/store/sidebar";
import {useAccountStore} from "@/store/account";
import {useEmailStore} from "@/store/email";
import {useFolderStore} from "@/store/folder";
import {emailRead, emailUnread} from "@/request/email";
import {starAdd, starCancel} from "@/request/star";
import {folderMove} from "@/request/folder";

// 列表里的标已读 / 标为未读 / 加星 / 取消星：成功后刷新侧边栏未读数
// （各视图按需取用：垃圾箱只用前两个，收件箱与星标四个都用）
export function useListHandlers() {
  const sidebarStore = useSidebarStore()

  function handleListRead(emailIds: number[]) {
    return emailRead(emailIds).then(() => {
      sidebarStore.refreshUnread()
    })
  }

  // 列表里的标为未读：handleListRead 的镜像
  function handleListUnread(emailIds: number[]) {
    return emailUnread(emailIds).then(() => {
      sidebarStore.refreshUnread()
    })
  }

  function handleStarAdd(emailId: number) {
    return starAdd(emailId).then(() => {
      sidebarStore.refreshUnread()
    })
  }

  function handleStarCancel(emailId: number) {
    return starCancel(emailId).then(() => {
      sidebarStore.refreshUnread()
    })
  }

  return {handleListRead, handleListUnread, handleStarAdd, handleStarCancel}
}

// 移动邮件到文件夹（收件箱 / 文件夹 / 全部邮件三处共用）：
// 成功后提示 + 发归属信号（各列表拼行/标脏）+ 刷新文件夹与侧边栏未读数
export function useMoveEmails() {
  const accountStore = useAccountStore()
  const emailStore = useEmailStore()
  const folderStore = useFolderStore()
  const sidebarStore = useSidebarStore()
  const { t } = useI18n()
  function moveEmails(emailIds: number | number[], folderId: number) {
    const ids = Array.isArray(emailIds) ? emailIds : [emailIds]
    return folderMove(ids, folderId, accountStore.currentAccountId).then(() => {
      ElMessage({ message: t('moveSuccessMsg'), type: 'success', plain: true })
      emailStore.pushDeleteIds(ids)
      folderStore.refresh()
      sidebarStore.refreshUnread()
    })
  }
  return { moveEmails }
}

// 勾选的邮件 id 列表：基于 email-scroll 暴露的 emailList（收件箱 / 垃圾箱 / 回收站三处共用）
export function useSelectedIds(scroll: Ref<MailScroll | null | undefined>) {
  return computed(() => {
    const list = scroll.value?.emailList || []
    return list.filter(e => e.checked).map(e => e.emailId)
  })
}
