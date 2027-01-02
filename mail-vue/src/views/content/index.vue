<template>
  <div class="box" :class="{ pane: props.pane }">
    <div class="header-actions">
      <!-- 详情页顶栏按钮也带文字，跟列表顶栏同一个 .toolbar-btn 样式（16px 图标 + 13px 文字），
           间距与内边距也跟列表统一；悬浮提示不要了，文字本身就是说明；
           触屏上标垃圾/取消垃圾/标为未读/导出/星标收进 ⋮ 菜单，电脑端直接显示
           （手机端顶栏一行放不下，2026-11-21 用户要求）；回收站电脑端只有返回/彻底删除/恢复/恢复到四个按钮，
           一行放得下、不折叠，恢复直接显示，回收站不要导出（2026-11-21 用户要求）；触屏回收站的恢复到收进 ⋮ -->
      <button v-if="!props.pane" class="toolbar-btn" @click="handleBack">
        <Icon icon="fluent:chevron-left-20-regular" width="16" height="16"/>
        <span>{{ $t('back') }}</span>
      </button>
      <button v-perm="'email:delete'" class="toolbar-btn" @click="handleDelete">
        <Icon icon="hugeicons:delete-02" width="16" height="16"/>
        <span>{{ emailStore.contentData.delType === 'trash' ? $t('deleteForever') : $t('delete') }}</span>
      </button>
      <!-- 详情页「移动到」：收件箱/文件夹/全部邮件详情里才有（收到的、当前账号的邮件）；
           目标是当前账号的文件夹（当前文件夹不列）+ 收件箱（收件箱详情里不用） -->
      <el-dropdown v-if="uiStore.finePointer && canMove" trigger="click" placement="bottom-start">
        <button class="toolbar-btn">
          <Icon icon="fluent:folder-arrow-right-20-regular" width="16" height="16"/>
          <span>{{ $t('moveTo') }}</span>
          <Icon icon="fluent:chevron-down-16-regular" width="14" height="14"/>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item v-for="f in moveTargets" :key="f.folderId" @click="handleMove(f.folderId)">
              <div class="right-dropdown-item">
                <Icon icon="fluent:folder-20-regular" width="20" height="20"/>
                <span>{{ f.name }}</span>
              </div>
            </el-dropdown-item>
            <el-dropdown-item v-if="currentMailbox !== 'inbox'" @click="handleMove(0)">
              <div class="right-dropdown-item">
                <Icon icon="fluent:mail-inbox-20-regular" width="20" height="20"/>
                <span>{{ $t('inbox') }}</span>
              </div>
            </el-dropdown-item>
            <el-dropdown-item v-if="hasPerm('folder:add')" divided @click="createFolderForEmail">
              <div class="right-dropdown-item">
                <Icon icon="ion:add-outline" width="20" height="20"/>
                <span>{{ $t('newFolder') }}</span>
              </div>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <button v-if="emailStore.contentData.delType === 'trash'" class="toolbar-btn" @click="handleRestore">
        <Icon icon="fluent:arrow-undo-20-regular" width="16" height="16"/>
        <span>{{ $t('restore') }}</span>
      </button>
      <!-- 详情页「恢复到」：回收站详情里才有（收到的、当前账号的邮件）；目标是当前账号的全部文件夹 + 收件箱 -->
      <el-dropdown v-if="uiStore.finePointer && canRestoreTo" trigger="click" placement="bottom-start">
        <button class="toolbar-btn">
          <Icon icon="fluent:folder-arrow-right-20-regular" width="16" height="16"/>
          <span>{{ $t('restoreTo') }}</span>
          <Icon icon="fluent:chevron-down-16-regular" width="14" height="14"/>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item v-for="f in restoreTargets" :key="f.folderId" @click="handleRestoreTo(f.folderId)">
              <div class="right-dropdown-item">
                <Icon icon="fluent:folder-20-regular" width="20" height="20"/>
                <span>{{ f.name }}</span>
              </div>
            </el-dropdown-item>
            <el-dropdown-item @click="handleRestoreTo(0)">
              <div class="right-dropdown-item">
                <Icon icon="fluent:mail-inbox-20-regular" width="20" height="20"/>
                <span>{{ $t('inbox') }}</span>
              </div>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <button v-if="uiStore.finePointer && emailStore.contentData.showSpam" v-perm="'email:delete'" class="toolbar-btn" @click="handleMarkSpam">
        <Icon class="icon-spam-badge" icon="hugeicons:mail-block-01" width="16" height="16"/>
        <span>{{ $t('markSpam') }}</span>
      </button>
      <button v-if="uiStore.finePointer && emailStore.contentData.delType === 'spam'" v-perm="'email:delete'" class="toolbar-btn" @click="handleUnspam">
        <Icon icon="fluent:arrow-undo-20-regular" width="16" height="16"/>
        <span>{{ $t('notSpam') }}</span>
      </button>
      <button v-if="uiStore.finePointer && emailStore.contentData.showStar" class="toolbar-btn" @click="changeStar">
        <Icon :icon="email.isStar ? 'fluent-color:star-16' : 'fluent:star-20-regular'" width="16" height="16"/>
        <span>{{ email.isStar ? $t('unstar') : $t('starIt') }}</span>
      </button>
      <button v-if="uiStore.finePointer && (['logic', 'spam'] as (string | null)[]).includes(emailStore.contentData.delType) && email.unread === emailConst.unread.READ" class="toolbar-btn" @click="handleMarkUnread">
        <Icon icon="fluent:mail-unread-20-regular" width="16" height="16"/>
        <span>{{ $t('markAsUnread') }}</span>
      </button>
      <button v-if="emailStore.contentData.showReply" class="toolbar-btn" @click="openReply">
        <Icon icon="fluent:arrow-reply-20-regular" width="16" height="16"/>
        <span>{{ $t('reply') }}</span>
      </button>
      <button v-if="emailStore.contentData.showReply" class="toolbar-btn" @click="openForward">
        <Icon icon="fluent:arrow-forward-20-regular" width="16" height="16"/>
        <span>{{ $t('forward') }}</span>
      </button>
      <button v-if="uiStore.finePointer && emailStore.contentData.delType !== 'trash'" class="toolbar-btn" @click="handleExport">
        <Icon icon="fluent:arrow-download-20-regular" width="16" height="16"/>
        <span>{{ $t('export') }}</span>
      </button>
      <!-- 触屏详情页 ⋮ 菜单：标为未读/标垃圾（或取消垃圾）/星标/导出；导出始终显示，菜单不会为空；
           回收站的 ⋮ 里只有恢复到各项（回收站不要导出；发件份没有恢复到，⋮ 不显示）；
           bottom-end：⋮ 在顶栏最右端，菜单右缘对齐触发器，不会超出屏幕右缘 -->
      <el-dropdown v-if="!uiStore.finePointer && (emailStore.contentData.delType !== 'trash' || canRestoreTo)" trigger="click" placement="bottom-end">
        <Icon class="icon" icon="fluent:more-vertical-20-regular" width="20" height="20" />
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item v-if="(['logic', 'spam'] as (string | null)[]).includes(emailStore.contentData.delType) && email.unread === emailConst.unread.READ" @click="handleMarkUnread">
              <div class="more-menu-item">
                <Icon icon="fluent:mail-unread-20-regular" width="20" height="20" />
                <span>{{ $t('markAsUnread') }}</span>
              </div>
            </el-dropdown-item>
            <el-dropdown-item v-if="emailStore.contentData.showSpam" v-perm="'email:delete'" @click="handleMarkSpam">
              <div class="more-menu-item">
                <Icon icon="hugeicons:mail-block-01" class="icon-huge icon-spam-badge" width="20" height="20" />
                <span>{{ $t('markSpam') }}</span>
              </div>
            </el-dropdown-item>
            <el-dropdown-item v-if="emailStore.contentData.delType === 'spam'" v-perm="'email:delete'" @click="handleUnspam">
              <div class="more-menu-item">
                <Icon icon="fluent:arrow-undo-20-regular" width="20" height="20" />
                <span>{{ $t('notSpam') }}</span>
              </div>
            </el-dropdown-item>
            <el-dropdown-item v-if="emailStore.contentData.showStar" @click="changeStar">
              <div class="more-menu-item">
                <Icon :icon="email.isStar ? 'fluent-color:star-16' : 'fluent:star-20-regular'" width="20" height="20" />
                <span>{{ email.isStar ? $t('unstar') : $t('starIt') }}</span>
              </div>
            </el-dropdown-item>
            <!-- 触屏详情页「移动到」平铺项，文案带「移至」 -->
            <template v-if="canMove">
              <el-dropdown-item v-for="f in moveTargets" :key="'mv-' + f.folderId" @click="handleMove(f.folderId)">
                <div class="more-menu-item">
                  <Icon icon="fluent:folder-20-regular" width="20" height="20" />
                  <span>{{ $t('moveToFolder', { name: f.name }) }}</span>
                </div>
              </el-dropdown-item>
              <el-dropdown-item v-if="currentMailbox !== 'inbox'" @click="handleMove(0)">
                <div class="more-menu-item">
                  <Icon icon="fluent:mail-inbox-20-regular" width="20" height="20" />
                  <span>{{ $t('moveToInbox') }}</span>
                </div>
              </el-dropdown-item>
              <el-dropdown-item v-if="hasPerm('folder:add')" @click="createFolderForEmail">
                <div class="more-menu-item">
                  <Icon icon="ion:add-outline" width="20" height="20" />
                  <span>{{ $t('newFolder') }}</span>
                </div>
              </el-dropdown-item>
            </template>
            <!-- 触屏回收站详情页「恢复到」平铺项，文案带「恢复到」；回收站不要导出 -->
            <template v-if="emailStore.contentData.delType === 'trash' && canRestoreTo">
              <el-dropdown-item v-for="f in restoreTargets" :key="'rs-' + f.folderId" @click="handleRestoreTo(f.folderId)">
                <div class="more-menu-item">
                  <Icon icon="fluent:folder-20-regular" width="20" height="20" />
                  <span>{{ $t('restoreToFolder', { name: f.name }) }}</span>
                </div>
              </el-dropdown-item>
              <el-dropdown-item @click="handleRestoreTo(0)">
                <div class="more-menu-item">
                  <Icon icon="fluent:mail-inbox-20-regular" width="20" height="20" />
                  <span>{{ $t('restoreToInbox') }}</span>
                </div>
              </el-dropdown-item>
            </template>
            <el-dropdown-item v-if="emailStore.contentData.delType !== 'trash'" @click="handleExport">
              <div class="more-menu-item">
                <Icon icon="fluent:arrow-download-20-regular" width="20" height="20" />
                <span>{{ $t('exportMail') }}</span>
              </div>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>
    <div></div>
    <el-scrollbar class="scrollbar">
      <div class="container">
        <div class="email-title">
          {{ email.subject }}
        </div>
        <div class="content">
          <div class="email-info">
            <div class="address-meta">
              <div class="send"><span class="send-source">{{$t('from')}}</span>
                <!-- 发件人卡片（Gmail 式）：悬停/点发件人弹出，显示头像、名字、邮箱再决定加不加；
                     已发送的发件人是自己，卡片照样弹（能看往来邮件），只不显示「添加到通讯录」 -->
                <el-popover
                    placement="bottom-start"
                    :width="300"
                    :trigger="uiStore.finePointer && uiStore.wideViewport ? ['hover', 'click'] : 'click'"
                    :show-after="300"
                    @show="onSenderCardShow"
                >
                  <template #reference>
                    <div class="send-name can-card" ref="sendNameRef" :class="{ 'is-wrapped': senderWrapped }">
                      <span class="send-name-title">{{ email.name }}</span>
                      <span class="send-email"><{{ email.sendEmail }}></span>
                      <span class="sent-via" v-if="sentViaEmail">
                        <el-tooltip effect="dark" :content="$t('sentVia', { email: sentViaEmail })">
                          <span>
                            <el-tag size="small" disable-transitions>{{ $t('sentViaTag') }}</el-tag>
                          </span>
                        </el-tooltip>
                      </span>
                    </div>
                  </template>
                  <div class="sender-card">
                    <div class="sender-card-top">
                      <span class="sender-card-avatar" :style="{ backgroundColor: senderAvatar.color }">{{ senderAvatar.letter }}</span>
                      <div class="sender-card-info">
                        <div class="sender-card-name">{{ email.name }}</div>
                        <div class="sender-card-email">{{ email.sendEmail }}</div>
                      </div>
                    </div>
                    <div class="sender-card-actions">
                      <el-button v-if="email.type === 0 && !senderInContacts" type="primary" size="small" :loading="senderCardAdding" class="sender-card-btn" @click="addSenderFromCard">
                        <Icon icon="fluent:person-add-20-regular" width="16" height="16" style="margin-right: 4px"/>{{ $t('addToContacts') }}
                      </el-button>
                      <div v-else-if="email.type === 0" class="sender-card-added">
                        <Icon icon="fluent:checkmark-20-regular" width="16" height="16"/>{{ $t('alreadyInContacts') }}
                      </div>
                      <el-button size="small" class="sender-card-btn" @click="viewExchangedEmails">
                        <Icon icon="fluent:mail-20-regular" width="16" height="16" style="margin-right: 4px"/>{{ $t('viewExchangedEmails') }}
                      </el-button>
                    </div>
                  </div>
                </el-popover>
              </div>
              <div class="receive">
                <span class="source">{{$t('recipient')}}</span>
                <span class="receive-email">
                  <template v-for="(item, index) in toRecipients" :key="index">{{ index ? ', ' : '' }}<span v-if="item.name" class="recipient-name">{{ item.name + ' ' }}</span>{{ item.address }}</template>
                </span>
              </div>
              <div class="receive" v-if="ccText"><span class="source">{{$t('cc')}}</span><span class="receive-email">{{ ccText }}</span></div>
              <div class="date">
                <div>{{ formatDetailDate(email.createTime) }}</div>
              </div>
              <div class="pair-count clickable" v-if="(email.pairCount ?? 0) > 1 && currentMailbox === 'all-mail'" @click="openPairs">
                <Icon icon="fluent:mail-copy-20-regular" width="16" height="16"/>
                <span>{{ $t('pairCountTip', {count: email.pairCount}) }}</span>
              </div>
            </div>
            <el-alert v-if="email.status === emailConst.status.BOUNCED" :closable="false" :title="toMessage(email.message)" class="email-msg" type="error" show-icon />
            <el-alert v-if="email.status === emailConst.status.COMPLAINED" :closable="false" :title="$t('complained')" class="email-msg" type="warning" show-icon />
            <el-alert v-if="email.status === emailConst.status.DELAYED" :closable="false" :title="$t('delayed')" class="email-msg" type="warning" show-icon />
          </div>
          <el-scrollbar v-if="email.content || email.text" class="htm-scrollbar" :class="!email.attList?.length ? 'bottom-distance' : ''">
            <ShadowHtml class="shadow-html" :html="formatImage(email.content)" v-if="email.content" />
            <pre v-else class="email-text" >{{email.text}}</pre>
          </el-scrollbar>
          <div class="att" v-if="email.attList?.length">
            <div class="att-title">
              <span>{{$t('attachments')}}</span>
              <span>{{$t('attCount',{total: email.attList.length})}}</span>
            </div>
            <div class="att-box">

              <div class="att-item" v-for="att in email.attList" :key="att.attId">
                <div class="att-icon" @click="previewerRef?.open(email.attList, att)">
                  <Icon v-bind="getIconByName(att.filename ?? '')" />
                </div>
                <div class="att-name" @click="previewerRef?.open(email.attList, att)">
                  {{ att.filename }}
                </div>
                <div class="att-size">{{ formatBytes(att.size ?? 0) }}</div>
                <div class="opt-icon att-icon">
                  <el-tooltip effect="dark" :content="$t('view')">
                    <Icon v-if="isImage(att.filename ?? '')" icon="fluent:eye-20-regular" width="20" height="20" @click="previewerRef?.open(email.attList, att)"/>
                  </el-tooltip>
                  <el-tooltip effect="dark" :content="$t('download')">
                    <a :href="cvtR2Url(att.key)" download>
                      <Icon icon="fluent:arrow-download-20-regular" width="20" height="20"/>
                    </a>
                  </el-tooltip>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </el-scrollbar>
    <el-dialog v-model="pairsVisible" :title="$t('pairListTitle')" width="min(480px, 92vw)" append-to-body>
      <div v-loading="pairsLoading" class="pair-list">
        <div v-for="row in pairRows" :key="row.emailId" class="pair-row" :class="{current: row.emailId === email.emailId}" @click="openPair(row)">
          <Icon :icon="row.type === 1 ? 'fluent:send-20-regular' : 'fluent:mail-inbox-20-regular'" width="18" height="18"/>
          <div class="pair-main">
            <div class="pair-account">{{ row.accountEmail || row.toEmail }}</div>
            <div class="pair-meta">{{ row.type === 1 ? $t('sentCopy') : $t('receivedCopy') }}<template v-if="row.isDel === 2"> · {{ $t('inTrash') }}</template><template v-if="row.isSpam"> · {{ $t('inSpam') }}</template><template v-if="row.emailId === email.emailId"> · {{ $t('currentCopy') }}</template></div>
          </div>
        </div>
      </div>
    </el-dialog>
    <delete-notify-dialog v-model="notifyDialog.visible" :message="notifyDialog.message"
                          :show-notify="notifyDialog.showNotify" :has-pair="notifyDialog.hasPair"
                          @confirm="onNotifyDialogConfirm"/>
    <att-previewer ref="previewerRef"/>
  </div>
</template>
<script setup lang="ts">
import { emailConst } from '@entity-const'
import type { EmailDetailVo } from '@entity/vo/email'
import type { EmailRow } from '@/types/email'
import type { AllEmailDeleteOptions } from '@/request/all-email'
import {hasPerm} from "@/perm/perm";
import {recipients} from "@/utils/mail-recipients";
import ShadowHtml from '@/components/shadow-html/index.vue'
import deleteNotifyDialog from "@/components/delete-notify-dialog/index.vue"
import {computed, reactive, ref, watch, onMounted, onUnmounted, nextTick} from "vue";
import {useRouter, useRoute} from 'vue-router'
import {ElMessage, ElMessageBox} from 'element-plus'
import {emailDelete, emailRead, emailUnread, emailRestore, emailPhysicsDelete, emailExport, downloadExport, emailMarkSpam, emailUnmarkSpam, emailPairs} from "@/request/email";
import {contactAdd, contactSuggest} from "@/request/contact";
import {avatarLetter} from "@/utils/avatar";
import {Icon} from "@iconify/vue";
import {useEmailStore} from "@/store/email";
import {useSidebarStore} from "@/store/sidebar";
import {useFolderStore} from "@/store/folder";
import {folderMove} from "@/request/folder";
import {useUserStore} from "@/store/user";
import {useAccountStore} from "@/store/account";
import {formatDetailDate} from "@/utils/day";
import {starAdd, starCancel} from "@/request/star";
import {formatBytes} from "@/utils/file-utils";
import {isImageFilename} from "@/utils/preview-types";
import {cvtR2Url,toOssDomain} from "@/utils/convert";
import {getIconByName} from "@/utils/icon-utils";
import attPreviewer from "@/components/att-previewer/index.vue";
import {useSettingStore} from "@/store/setting";
import {allEmailDelete} from "@/request/all-email";
import {useUiStore} from "@/store/ui";

// 详情行 = 列表摘要 + 详情接口字段（副本数/管理员视角邮箱等 fork 字段）
type DetailEmail = EmailRow & {
  pairCount?: number
  senderEmail?: string
  cc?: string
  message?: string
  folderId?: number
}
interface PairRow {
  emailId: number
  type?: number
  accountEmail?: string
  toEmail?: string
  isDel?: number
  isSpam?: number
  [key: string]: unknown
}
import {useI18n} from "vue-i18n";
const { t } = useI18n()

// pane 模式：嵌在三栏阅读的右边看正文，返回/删除等操作只清掉当前选中，不跳路由
const props = defineProps({
  pane: {
    type: Boolean,
    default: false
  }
})

const uiStore = useUiStore();
const settingStore = useSettingStore();
const accountStore = useAccountStore();
const emailStore = useEmailStore();
const sidebarStore = useSidebarStore();
const folderStore = useFolderStore();
const userStore = useUserStore();
const router = useRouter()
const route = useRoute()

// 管理员删除通知弹窗：仅全部邮件详情页，删到别人的邮件、或邮件带副本时出现
const notifyDialog = reactive({
  visible: false,
  message: '',
  showNotify: true,
  hasPair: false,
})

function onNotifyDialogConfirm(opts: AllEmailDeleteOptions) {
  allEmailDelete([email.value.emailId], opts).then((deletedIds) => {
    ElMessage({
      message: t('delSuccessMsg'),
      type: 'success',
      plain: true,
    })
    // 成对删除时后端返回实际删掉的全部 id（含副本），列表按它移除
    emailStore.pushDeleteIds(Array.isArray(deletedIds) && deletedIds.length ? deletedIds : [email.value.emailId])
  })
  handleBack()
}
const sendNameRef = ref<HTMLElement | null>(null)
const senderWrapped = ref(false)
let senderResizeObserver: ResizeObserver | null = null

const previewerRef = ref<InstanceType<typeof attPreviewer> | null>(null)

// 副本列表：点「共N份」列出同批全部副本，点哪份看哪份
const pairsVisible = ref(false)
const pairsLoading = ref(false)
const pairRows = ref<PairRow[]>([])
async function openPairs() {
  pairsVisible.value = true
  pairsLoading.value = true
  try {
    pairRows.value = await emailPairs(email.value.emailId, currentMailbox.value === 'all-mail') as PairRow[]
  } finally {
    pairsLoading.value = false
  }
}
function openPair(row: PairRow) {
  pairsVisible.value = false
  if (row.emailId === email.value.emailId) return
  emailStore.contentData.email = {...row, pairCount: pairRows.value.length} as EmailRow
  loadCurrentDetail()
}


const summary = computed(() => emailStore.contentData.email)
// 详情正文只在内存缓存（loadDetail，上游 20916dd 立即跳转）：独立详情页与三栏
// 阅读栏（pane）都在这里按选中邮件加载；先用摘要占位渲染头部，正文到了再换上。
// 不给正文接口加 HTTP 缓存头，关掉网页不留正文（用户规矩）。
// isStar 不在详情接口里（星标是关联表），从摘要带过来；unread 以摘要的本地状态为准，
// 避免刚标的已读/未读被详情的旧值盖回去。
const email = ref<DetailEmail>(mergeDetail(null))
function mergeDetail(detail: EmailDetailVo | null): DetailEmail {
  const base = (summary.value || {}) as DetailEmail
  if (!detail) return {...base, emailId: base.emailId || 0, content: '', text: '', attList: [], recipient: base.recipient || '[]'} as DetailEmail
  return {...base, ...detail, isStar: base.isStar ?? (detail as DetailEmail).isStar ?? 0, unread: base.unread ?? detail.unread} as DetailEmail
}
async function loadCurrentDetail() {
  const id = summary.value?.emailId
  if (!id) return
  if (email.value?.emailId !== id || !email.value?.attList?.length && !email.value?.content && !email.value?.text) {
    email.value = mergeDetail(null)
  }
  try {
    const detail = await emailStore.loadDetail(id, currentMailbox.value === 'all-mail')
    if (detail && summary.value?.emailId === id) email.value = mergeDetail(detail)
    return detail
  } catch (e) {
    console.error(e)
    return null
  }
}
watch(() => summary.value?.emailId, () => { if (props.pane) loadCurrentDetail() })
onMounted(async () => {
  const detail = await loadCurrentDetail()
  // 独立详情页正文拉不到就退回列表，不停在只有头部的空页
  if (!props.pane && !detail && !email.value?.content && !email.value?.text) {
    if (window.history.state?.back) router.back()
    else router.replace({name: 'email'})
  }
})

function displayName(name?: string | null, address?: string | null) {
  const label = name?.trim() || ''
  const prefix = address?.trim().split('@')[0]
  return label.toLowerCase() === prefix?.toLowerCase() ? '' : label
}
const toRecipients = computed(() => recipients(email.value ?? {}).map(({name, address}) => ({
  name: displayName(name, address),
  address
})))
const ccText = computed(() => recipients({recipient: email.value.cc ?? ''}).map(item => item.address).join(', '))

const sentViaEmail = computed(() => {
  const raw = String(email.value.senderEmail || '').trim()
  if (!raw) return ''
  const matched = raw.match(/<([^>]+)>/)
  const address = (matched ? matched[1] : raw).trim()
  if (!address || address.toLowerCase() === String(email.value?.sendEmail || '').trim().toLowerCase()) return ''
  return address
})

// 发件人卡片（Gmail 式）：弹出时查是否已在通讯录里
const senderInContacts = ref(false)
const senderCardAdding = ref(false)
const senderAvatar = computed(() => avatarLetter(email.value?.name, email.value?.sendEmail))

watch(() => email.value?.emailId, () => {
  senderInContacts.value = false
  userMarkedUnread = false
})

async function onSenderCardShow() {
  const addr = String(email.value?.sendEmail || '').trim()
  if (!addr) return
  try {
    const found = await contactSuggest(addr)
    senderInContacts.value = (found || []).some(c => String(c.email || '').toLowerCase() === addr.toLowerCase())
  } catch (e) {
    console.error(e)
  }
}

async function addSenderFromCard() {
  const addr = String(email.value?.sendEmail || '').trim()
  if (!addr) return
  senderCardAdding.value = true
  try {
    await contactAdd({name: email.value?.name || '', email: addr})
    senderInContacts.value = true
    ElMessage({message: t('addedToContacts'), type: 'success', plain: true})
  } catch (e) {
    // 失败提示由 axios 拦截器统一弹出，这里只记日志
    console.error(e)
  }
  senderCardAdding.value = false
}

// 查看往来邮件：进往来邮件视图，看与对方的收发往来（来信 + 自己发给对方的）
// 不跳全部邮件——普通用户没有全部邮件功能
function viewExchangedEmails() {
  const addr = String(email.value?.sendEmail || '').trim()
  if (!addr) return
  router.push({name: 'exchanged', query: {address: addr}})
}

watch(() => accountStore.currentAccountId, () => {
  handleBack()
})

let readRequesting = false
// 用户手动标为未读的标记：置位后 tryMarkRead 不再把这封邮件标回已读，
// 防止详情数据晚到时监听触发 tryMarkRead、悄悄撤销用户的标未读；
// 切换查看的邮件或详情页卸载时清除
let userMarkedUnread = false

function contentWidth(el: Element) {
  const range = document.createRange()
  range.selectNodeContents(el)
  const width = range.getBoundingClientRect().width
  range.detach()
  return width
}

function updateSenderWrap() {
  const root = sendNameRef.value
  if (!root) return
  const name = root.querySelector('.send-name-title')
  const mail = root.querySelector('.send-email')
  const tag = root.querySelector('.sent-via')
  if (!name || !mail) {
    senderWrapped.value = false
    return
  }
  const gap = 6
  let need = contentWidth(name) + gap + contentWidth(mail)
  if (tag) need += gap + contentWidth(tag)
  senderWrapped.value = need > root.clientWidth + 0.5
}


function tryMarkRead() {
  if (!emailStore.contentData.showUnread || readRequesting || userMarkedUnread) return
  const current = email.value
  if (!current?.emailId || current.unread !== emailConst.unread.UNREAD) return

  // 点开即标已读，不等详情数据：详情靠完整列表预取，慢网上可能十几秒才到、
  // 失败了更是一直不到，等它就导致点开看了还是未读；点开本身就是已读的意思

  readRequesting = true
  const emailId = current.emailId
  current.unread = emailConst.unread.READ
  emailStore.updateCachedEmail(emailId, {unread: emailConst.unread.READ})
  emailStore.markListRead(emailId)
  emailRead([emailId]).finally(() => {
    readRequesting = false
    // 点开邮件即标已读，未读数变了，「有未读时显示」的条目靠它决定显隐
    sidebarStore.refreshUnread()
  })
}

// 详情页标为未读：tryMarkRead 的反向操作，本地状态先改回未读，成功后刷新侧边栏未读数
const handleMarkUnread = () => {
  const current = email.value
  if (!current?.emailId || current.unread !== emailConst.unread.READ) return
  const emailId = current.emailId
  // 先置标志：详情数据晚到触发的 tryMarkRead 监听会跳过，不再把这封标回已读
  userMarkedUnread = true
  current.unread = emailConst.unread.UNREAD
  emailStore.updateCachedEmail(emailId, {unread: emailConst.unread.UNREAD})
  emailStore.markListUnread(emailId)
  emailUnread([emailId]).then(() => {
    sidebarStore.refreshUnread()
  })
}

watch(
  () => [
    email.value?.emailId,
    email.value?.content,
    email.value?.text
  ],
  () => tryMarkRead(),
  // immediate：独立详情页正文由路由守卫预载、挂载时已就绪，不加 immediate 监听永不触发、点开不标已读
  { flush: 'post', immediate: true }
)

watch(
  () => [email.value?.name, email.value?.sendEmail, sentViaEmail.value],
  () => nextTick(updateSenderWrap)
)

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown);
  senderResizeObserver = new ResizeObserver(() => updateSenderWrap())
  if (sendNameRef.value) senderResizeObserver.observe(sendNameRef.value)
  nextTick(updateSenderWrap)
})

onUnmounted(() => {
  emailStore.contentData.showUnread = false;
  emailStore.contentData.showSpam = false;
  readRequesting = false
  userMarkedUnread = false
  window.removeEventListener('keydown', handleKeyDown);
  senderResizeObserver?.disconnect()
})

function handleKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return;
  // 预览器开着时 Esc 只关预览，不触发返回（预览器自己的 Esc 监听随后会关闭面板）
  if (previewerRef.value?.isOpen?.()) return;
  if (document.querySelector('.el-message-box')) return;
  const writeBox = document.querySelector<HTMLElement>('.write-box');
  if (writeBox && writeBox.offsetParent !== null) return;
  // 右键菜单（下拉菜单）打开时，Esc 只关菜单本身，不清空正文选择
  for (const menu of document.querySelectorAll<HTMLElement>('.el-dropdown-menu')) {
    if (menu.offsetParent !== null) return;
  }
  handleBack();
}

async function openReply() {
  await loadCurrentDetail()
  uiStore.writerRef?.openReply(email.value)
}

async function openForward() {
  await loadCurrentDetail()
  uiStore.writerRef?.openForward(email.value)
}

function toMessage(message?: string | null) {
  return  message ? JSON.parse(message).message : '';
}

function formatImage(content: string) {
  content = content || '';
  const domain = settingStore.settings.r2Domain;
  return content.replace(/{{domain}}/g, toOssDomain(domain) + '/');
}

function isImage(filename: string) {
  return isImageFilename(filename)
}

function changeStar() {
  if (email.value.isStar) {
    email.value.isStar = 0;
    starCancel(email.value.emailId).then(() => {
      email.value.isStar = 0;
      emailStore.cancelStarEmailId = email.value.emailId
      setTimeout(() => emailStore.cancelStarEmailId = 0)
      emailStore.starScroll?.deleteEmail([email.value.emailId])
      sidebarStore.refreshUnread()
    }).catch((e) => {
      console.error(e)
      email.value.isStar = 1;
    })
  } else {
    email.value.isStar = 1;
    starAdd(email.value.emailId).then(() => {
      email.value.isStar = 1;
      emailStore.addStarEmailId = email.value.emailId
      setTimeout(() => emailStore.addStarEmailId = 0)
      emailStore.starScroll?.addItem(email.value)
      sidebarStore.refreshUnread()
    }).catch((e) => {
      console.error(e)
      email.value.isStar = 0;
    })
  }
}

// 当前详情属于哪个邮箱：独立详情页（路由 content）看路由 mailbox；
// 三栏阅读栏里路由还停在列表页（/folder/:id 等），mailbox 看上次列表路由
// （lastListRoute 由 router afterEach 维护：email=收件箱、folder、all-email）
const currentMailbox = computed(() => {
  if (route.meta.name === 'content') return String(route.params.mailbox ?? '')
  return ({ email: 'inbox', folder: 'folder', 'all-email': 'all-mail' } as Record<string, string>)[emailStore.lastListRoute ?? ''] ?? ''
})

// 详情页「移动到」是否显示：收件箱/文件夹/全部邮件详情 + 收到的 + 当前账号的邮件
const canMove = computed(() =>
  ['inbox', 'folder', 'all-mail'].includes(currentMailbox.value)
  && email.value?.type === 0
  && email.value?.accountId === accountStore.currentAccountId
)
// 移动目标：当前账号的文件夹（当前文件夹不列出来）
// 正在创建中的临时行不列出来：它还没有真实 id，移进去后端会报文件夹不存在
const moveTargets = computed(() =>
  folderStore.folders.filter(f => !f._pending && f.folderId !== (email.value?.folderId || 0))
)

// 详情页移动：成功后提示 + 归属信号 + 刷新文件夹与侧边栏未读，返回列表
// （邮件已离开当前视图，留在详情页没有意义，跟删除一样返回）
const handleMove = (folderId: number) => {
  if (!email.value?.emailId) return
  const emailId = email.value.emailId
  optimisticLeave(emailId, () => folderMove([emailId], folderId, email.value.accountId ?? accountStore.currentAccountId).then(() => {
    ElMessage({ message: t('moveSuccessMsg'), type: 'success', plain: true })
    emailStore.pushDeleteIds([emailId])
    folderStore.refresh()
    sidebarStore.refreshUnread()
  }))
}

// 「新建文件夹」入口（上游 ee25962）：建好后把这封移进去并返回列表（跟移动到已有文件夹一致）
const createFolderForEmail = () => {
  if (!email.value?.emailId) return
  uiStore.openFolderEditor([email.value.emailId], email.value.accountId ?? accountStore.currentAccountId, handleBack)
}

const handleBack = () => {
  if (props.pane) {
    emailStore.contentData.email = null
    return
  }
  router.back()
}

// 乐观更新（上游 4ebc26d）：详情页操作先返回列表、行先隐藏，请求后台跑；
// 失败清标记，行在列表里回来（错误提示由 axios 拦截器弹）
function optimisticLeave(emailId: number, request: () => Promise<unknown>) {
  emailStore.pendingRemovals.set(emailId, 'move')
  handleBack()
  Promise.resolve().then(request).finally(() => emailStore.pendingRemovals.delete(emailId))
}

const handleExport = () => {
  if (!email.value?.emailId) return;
  emailExport([email.value.emailId]).then(res => {
    downloadExport(res);
  }).catch(e => {
    console.error(e);
    ElMessage({message: t('exportFailed'), type: 'error', plain: true});
  });
}

// 详情页删除的撤销目标：来源列表 + 该邮件在列表里的行对象与下标；
// 触屏才给撤销，桌面不给；来源必须是收件箱/已发送/星标/垃圾箱之一，
// 且地址栏 mailbox 与上次列表路由一致（附件页/往来邮件点进来的详情不算）
function getDetailUndoTarget() {
  if (uiStore.finePointer) return null
  const mailboxView = ({ inbox: 'email', sent: 'send', starred: 'star', spam: 'spam', folder: 'folder' } as Record<string, string>)[String(route.params.mailbox)]
  if (!mailboxView || emailStore.lastListRoute !== mailboxView) return null
  const scroll = ({ email: emailStore.emailScroll, send: emailStore.sendScroll, star: emailStore.starScroll, spam: emailStore.spamScroll, folder: emailStore.folderScroll } as Record<string, typeof emailStore.emailScroll>)[mailboxView]
  const list = scroll?.emailList
  if (!list?.length) return null
  const index = list.findIndex(e => e.emailId === email.value?.emailId)
  if (index < 0) return null
  return { view: mailboxView, item: { emailId: email.value.emailId, email: list[index], index } }
}

const handleDelete = () => {
  const delType = emailStore.contentData.delType
  if (delType !== 'logic' && delType !== 'trash' && delType !== 'spam') {
    const v = settingStore.settings.adminDelNotify
    const enabled = v === undefined || v === null || v !== 0
    const myEmail = (userStore.user?.email || '').toLowerCase()
    const other = !!email.value.userEmail && email.value.userEmail.toLowerCase() !== myEmail
    const showNotify = enabled && other
    const hasPair = (email.value.pairCount ?? 0) > 1
    if (showNotify || hasPair) {
      notifyDialog.message = t('delEmailConfirm')
      notifyDialog.showNotify = showNotify
      notifyDialog.hasPair = hasPair
      notifyDialog.visible = true
      return
    }
  }
  ElMessageBox.confirm(emailStore.contentData.delType === 'trash' ? t('delForeverOneConfirm') : t('delEmailConfirm'), {
    confirmButtonText: t('confirm'),
    cancelButtonText: t('cancel'),
    type: 'warning'
  }).then(() => {
    if (emailStore.contentData.delType === 'logic' || emailStore.contentData.delType === 'spam') {
      // 触屏详情页删除加撤销：删之前先把撤销目标取下来（成功后行已拼掉、取不到），
      // 成功后写进 store 交给列表弹撤销条，代替成功提示
      const undoTarget = getDetailUndoTarget()
      emailDelete([email.value.emailId]).then(() => {
        if (undoTarget) {
          emailStore.pendingUndo = { view: undoTarget.view, items: [undoTarget.item], ts: Date.now() }
        } else {
          ElMessage({
            message: t('delSuccessMsg'),
            type: 'success',
            plain: true,
          })
        }
        emailStore.pushDeleteIds([email.value.emailId])
        sidebarStore.refreshUnread()
      })
    } else if (emailStore.contentData.delType === 'trash') {

      emailPhysicsDelete([email.value.emailId]).then(() => {
        ElMessage({
          message: t('delSuccessMsg'),
          type: 'success',
          plain: true,
        })
        emailStore.pushDeleteIds([email.value.emailId])
        sidebarStore.refreshUnread()
      })
    } else  {

      allEmailDelete([email.value.emailId]).then(() => {
        ElMessage({
          message: t('delSuccessMsg'),
          type: 'success',
          plain: true,
        })
        emailStore.pushDeleteIds([email.value.emailId])
        sidebarStore.refreshUnread()
      })
    }

    handleBack()
  })
}

const handleRestore = () => {
  const emailId = email.value.emailId
  optimisticLeave(emailId, () => emailRestore([emailId]).then(() => {
    ElMessage({ message: t('restoreSuccessMsg'), type: 'success', plain: true })
    emailStore.pushDeleteIds([emailId])
    folderStore.refresh()
    sidebarStore.refreshUnread()
  }))
}

// 详情页「恢复到」是否显示：回收站详情 + 收到的 + 当前账号的邮件
const canRestoreTo = computed(() =>
  emailStore.contentData.delType === 'trash'
  && email.value?.type === 0
  && email.value?.accountId === accountStore.currentAccountId
)
// 恢复目标：当前账号的全部文件夹（在回收站里，原文件夹也是合法目标）+ 收件箱
// 正在创建中的临时行不列出来：它还没有真实 id，恢复进去后端会报文件夹不存在
const restoreTargets = computed(() => folderStore.folders.filter(f => !f._pending))

// 详情页恢复到文件夹：成功后提示 + 归属信号 + 刷新文件夹与侧边栏未读，返回列表
const handleRestoreTo = (folderId: number) => {
  if (!email.value?.emailId) return
  const emailId = email.value.emailId
  optimisticLeave(emailId, () => emailRestore([emailId], folderId).then(() => {
    ElMessage({ message: t('restoreSuccessMsg'), type: 'success', plain: true })
    emailStore.pushDeleteIds([emailId])
    folderStore.refresh()
    sidebarStore.refreshUnread()
  }))
}

const handleMarkSpam = () => {
  const emailId = email.value.emailId
  optimisticLeave(emailId, () => emailMarkSpam([emailId]).then(() => {
    ElMessage({
      message: t('markSpamSuccessMsg'),
      type: 'success',
      plain: true,
    })
    emailStore.pushDeleteIds([emailId])
    sidebarStore.refreshUnread()
  }))
}

const handleUnspam = () => {
  const emailId = email.value.emailId
  optimisticLeave(emailId, () => emailUnmarkSpam([emailId]).then(() => {
    ElMessage({
      message: t('unspamSuccessMsg'),
      type: 'success',
      plain: true,
    })
    emailStore.pushDeleteIds([emailId])
    sidebarStore.refreshUnread()
  }))
}
</script>
<style scoped lang="scss">
.box {
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

/* 三栏阅读窗：正文区收窄一点，附件盒子不设最小宽，避免窄窗下被裁 */
.box.pane {
  .container {
    padding-left: 16px;
    padding-right: 16px;
  }
  .att-box {
    min-width: 0;
  }
  /* 顶栏右端给阅读栏的两个切换按钮（.reading-pane-toggles，宽约 57px）留 72px，
     窄窗下按钮换行也不会顶到它们下面 */
  .header-actions {
    padding-right: 72px;
  }
}

.header-actions {
  padding: 8px 10px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  box-shadow: var(--header-actions-border);
  font-size: 18px;
  .icon {
    cursor: pointer;
  }
}

/* ⋮ 菜单项：图标 + 文字横排（跟列表右键菜单的 right-dropdown-item 一个样子） */
.more-menu-item {
  display: flex;
  gap: 10px;
  align-items: center;
}


.scrollbar {
  flex: 1;
  min-height: 0;
  width: 100%;
}

/* 发件人卡片（el-popover 内容传送到 body，样式须放顶层，不能嵌在 .container 下面） */
.sender-card {
  .sender-card-top {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 12px;
  }
  .sender-card-avatar {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 17px;
    font-weight: 600;
    flex-shrink: 0;
    user-select: none;
  }
  .sender-card-info {
    min-width: 0;
  }
  .sender-card-name {
    font-size: 15px;
    font-weight: 600;
    color: var(--el-text-color-primary);
    overflow-wrap: anywhere;
  }
  .sender-card-email {
    font-size: 13px;
    color: var(--el-text-color-secondary);
    overflow-wrap: anywhere;
  }
  .sender-card-actions {
    display: flex;
    gap: 8px;
  }
  .sender-card-btn {
    flex: 1;
  }
  .sender-card-added {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    font-size: 13px;
    color: var(--el-text-color-secondary);
    padding: 4px 0;
  }
}

.container {
  font-size: 14px;
  padding-left: 20px;
  padding-right: 20px;
  padding-top: 10px;
  @media (max-width: 1023px) {
    padding-left: 15px;
    padding-right: 15px;
  }

  .email-title {
    font-size: 20px;
    font-weight: bold;
    margin-bottom: 10px;
  }

  .htm-scrollbar {
  }

  .content {
    display: flex;
    flex-direction: column;

    .att {
      margin-top: 30px;
      margin-bottom: 30px;
      border: 1px solid var(--light-border-color);
      padding: 14px;
      border-radius: 6px;
      width: fit-content;
      .att-box {
        min-width: min(410px,calc(100vw - 60px));
        max-width: 600px;
        display: grid;
        gap: 12px;
        grid-template-rows: 1fr;
      }

      .att-title {
        margin-bottom: 8px;
        display: flex;
        justify-content: space-between;
        span:first-child {
          font-weight: bold;
        }
      }

      .att-item {
        cursor: pointer;
        div {
          align-self: center;
        }
        background: var(--light-ill);
        padding: 5px 7px;
        border-radius: 4px;
        align-self: start;
        display: grid;
        grid-template-columns: auto 1fr auto auto;
        .att-icon {
          display: grid;
        }

        .att-size {
          color: var(--secondary-text-color);
        }

        .att-name {
          margin-left: 8px;
          margin-right: 8px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          word-break: break-all;
        }

        .att-image {
          width: 60px;
          height: 60px;
          object-fit: contain;
        }

        .opt-icon {
          padding-left: 10px;
          color: var(--secondary-text-color);
          align-items: center;
          display: flex;
          gap: 8px;
          cursor: pointer;
          a {
            color: var(--secondary-text-color);
            align-items: center;
            display: flex;
          }
        }
      }
    }

    .email-info {

      border-bottom: 1px solid var(--light-border-color);
      margin-bottom: 20px;
      padding-bottom: 8px;
      @media (max-width: 1024px) {
        margin-bottom: 15px;
      }
      .date {
        color: #5e5e5e;
        margin-bottom: 6px;
      }

      .pair-count {
        display: flex;
        align-items: center;
        gap: 4px;
        color: var(--regular-text-color);
        margin-bottom: 6px;
      }
      .pair-count.clickable { cursor: pointer; }
      .pair-count.clickable:hover { color: var(--el-color-primary); }

      .email-msg {
        max-width: 400px;
        width: fit-content;
        margin-bottom: 15px;
      }

      .address-meta {
        display: grid;
        grid-template-columns: max-content minmax(0, 1fr);
        column-gap: 10px;
        row-gap: 6px;
        align-items: baseline;
      }

      .send,
      .receive {
        display: contents;
      }

      .send {
        .send-name {
          color: #5e5e5e;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          column-gap: 6px;
          /* 只占文字的宽度：原来是块级元素撑满整行，鼠标放到行内空白处也会弹出名片 */
          width: fit-content;
          max-width: 100%;

          &.can-card {
            cursor: pointer;
          }

          .send-email {
            max-width: 100%;
            overflow-wrap: anywhere;
          }

          &.is-wrapped {
            .send-name-title {
              order: 1;
            }

            .sent-via {
              order: 2;
            }

            .send-email {
              order: 3;
              flex-basis: 100%;
            }
          }
        }
      }

      .send-name-title,
      .recipient-name {
        color: var(--el-text-color-primary);
        font-weight: normal;
      }

      .receive {
        .receive-email {
          max-width: 700px;
          word-break: break-word;
        }
        > span:nth-child(2) {
          color: #5e5e5e;
        }
      }

      .date {
        grid-column: 1 / -1;
      }

      .send-source,
      .source {
        white-space: nowrap;
        font-weight: bold;
        text-align: left;
      }

    }
  }
}

.shadow-html::after  {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: var(--message-block-color); /* 半透明黑色蒙层 */
  pointer-events: none; /* 不影响点击 */
}

.email-text {
  font-family: inherit;
  white-space: pre-wrap;
  word-break: break-word;
  margin: 0;
}

.bottom-distance {
  margin-bottom: 30px;
}


.pair-list { min-height: 60px; }
.pair-row { display: flex; align-items: center; gap: 10px; padding: 10px 8px; border-radius: 8px; cursor: pointer; }
.pair-row:hover { background: var(--el-fill-color-light); }
.pair-row.current { background: var(--el-color-primary-light-9); }
.pair-account { font-size: 14px; }
.pair-meta { font-size: 12px; color: var(--regular-text-color); margin-top: 2px; }
</style>
