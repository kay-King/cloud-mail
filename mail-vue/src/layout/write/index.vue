<template>
  <div class="send" v-show="show" :style="sendStyle">
    <div class="write-box">
      <div class="title">
        <div class="title-left">
          <span class="title-text">
            <Icon icon="hugeicons:quill-write-01" width="28" height="28"/>
          </span>
          <span class="sender">{{ $t('sender') }}:</span>
          <span class="sender-name">{{ form.name }}</span>
          <span class="send-email"><{{ form.sendEmail }}></span>
        </div>
        <button type="button" class="close-btn" @click="close" :aria-label="$t('close')">
          <Icon icon="fluent:dismiss-20-regular" width="20" height="20"/>
        </button>
      </div>
      <div class="container">
        <div class="address-fields">
          <el-input-tag  @add-tag="addTagChange" tag-type="primary" @input="value => updateSuggest('receive', value)" size="large" v-model="form.receiveEmail" >
            <template #prefix>
              <div class="item-title" >{{ $t('recipient') }}</div>
              <el-select
                  ref="mySelect"
                  class="write-select"
                  popper-class="write-select"
                  :show-arrow="false"
                  :no-match-text="' '"
                  :no-data-text="' '"
                  @visible-change="status => suggestStatusChange('receive', status)"
                  @change="value => suggestChange('receive', value)"
              >
                <el-option
                    v-for="item in selectRecipientList"
                    :key="item.value"
                    :label="item.label"
                    :value="item.value"
                    style="color: var(--secondary-text-color);"
                />
              </el-select>
            </template>
            <template #suffix>
              <div class="address-actions">
                <button type="button" class="address-toggle" v-if="form.manyType !== 'divide'" @click.stop="toggleCcBcc">{{ $t('cc') }}/{{ $t('bcc') }}</button>
                <el-tooltip effect="dark" :content="$t('chooseContacts')">
                  <Icon icon="fluent:person-add-20-regular" width="20" height="20" class="add-contact" @click.stop="openContacts('receive')" />
                </el-tooltip>
              </div>
            </template>
          </el-input-tag>
          <el-input-tag v-if="form.manyType !== 'divide' && showCc" ref="ccInputRef" tag-type="primary" size="large" v-model="form.ccEmail" @input="value => updateSuggest('cc', value)" @add-tag="addCcTag">
            <template #prefix>
              <div class="item-title">{{ $t('cc') }}</div>
              <el-select
                  ref="ccSelectRef"
                  class="write-select"
                  popper-class="write-select"
                  :show-arrow="false"
                  :no-match-text="' '"
                  :no-data-text="' '"
                  @visible-change="status => suggestStatusChange('cc', status)"
                  @change="value => suggestChange('cc', value)"
              >
                <el-option
                    v-for="item in ccSuggestList"
                    :key="item.value"
                    :label="item.label"
                    :value="item.value"
                    style="color: var(--secondary-text-color);"
                />
              </el-select>
            </template>
            <template #suffix>
              <div class="address-actions">
                <el-tooltip effect="dark" :content="$t('chooseContacts')">
                  <Icon icon="fluent:person-add-20-regular" width="20" height="20" class="add-contact" @click.stop="openContacts('cc')" />
                </el-tooltip>
              </div>
            </template>
          </el-input-tag>
          <el-input-tag v-if="form.manyType !== 'divide' && showBcc" ref="bccInputRef" tag-type="primary" size="large" v-model="form.bccEmail" @input="value => updateSuggest('bcc', value)" @add-tag="addBccTag">
            <template #prefix>
              <div class="item-title">{{ $t('bcc') }}</div>
              <el-select
                  ref="bccSelectRef"
                  class="write-select"
                  popper-class="write-select"
                  :show-arrow="false"
                  :no-match-text="' '"
                  :no-data-text="' '"
                  @visible-change="status => suggestStatusChange('bcc', status)"
                  @change="value => suggestChange('bcc', value)"
              >
                <el-option
                    v-for="item in bccSuggestList"
                    :key="item.value"
                    :label="item.label"
                    :value="item.value"
                    style="color: var(--secondary-text-color);"
                />
              </el-select>
            </template>
            <template #suffix>
              <div class="address-actions">
                <el-tooltip effect="dark" :content="$t('chooseContacts')">
                  <Icon icon="fluent:person-add-20-regular" width="20" height="20" class="add-contact" @click.stop="openContacts('bcc')" />
                </el-tooltip>
              </div>
            </template>
          </el-input-tag>
        </div>
        <el-input v-model="form.subject" :placeholder="t('subject')" size="large"  @focus="hideEmptyCcBcc" style="padding-bottom: 4px" />
        <tinyEditor :def-value="defValue" ref="editor" @change="change" @focus="focusChange" />
        <div class="button-item">
          <button type="button" class="att-add" @click="chooseFile" :aria-label="$t('addAttachment')">
            <Icon icon="fluent:attach-20-regular" width="20" height="20"/>
            <span>{{ $t('attach') }}</span>
          </button>
          <input ref="fileInputRef" type="file" multiple style="display: none" @change="onFilesSelected"/>
          <button type="button" class="att-clear" @click="clearContent" :aria-label="$t('clearContent')">
            <Icon icon="fluent:clear-formatting-20-regular" width="20" height="20"/>
            <span>{{ $t('clearAll') }}</span>
          </button>
          <div class="att-list" v-show="form.attachments.length">
            <div class="att-item" v-for="(item,index) in form.attachments" :key="index">
              <Icon v-bind="getIconByName(item.filename)"/>
              <span class="att-filename">{{ item.filename }}</span>
              <span class="att-size">{{ formatBytes(item.size) }}</span>
              <el-tooltip effect="dark" :content="$t('removeAttachment')">
                <Icon style="cursor: pointer;" icon="fluent:dismiss-20-regular" @click="delAtt(index)"
                      width="20" height="20"/>
              </el-tooltip>
            </div>
          </div>
          <div class="send-wrap">
            <el-dropdown split-button type="primary" trigger="click" @click="sendEmail" @command="selectSendMode">
              {{ sendButtonLabel }}
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="together">
                    {{ togetherSendLabel }}
                  </el-dropdown-item>
                  <el-dropdown-item command="divide">
                    {{ separateSendLabel }}
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </div>
      </div>
    </div>
    <el-dialog top="10vh" v-model="showContacts" @closed="clearSelectContact" :title="t('chooseContacts')">
      <el-tabs v-model="contactTab" @tab-click="clearSelectContact">
        <el-tab-pane :label="t('contacts')" name="book"/>
        <el-tab-pane :label="t('recentContacts')" name="recent"/>
      </el-tabs>
      <el-table class="contacts-table" ref="contactsTabRef" row-key="email" :data="dialogContacts" style="height: 400px" @row-click="toggleContactRow">
        <el-table-column type="selection" width="32" />
        <el-table-column v-if="contactTab === 'book'" property="name" :label="t('contactName')" width="120">
          <template #default="props">
            <div class="email-row">{{ props.row.name }}</div>
          </template>
        </el-table-column>
        <el-table-column property="email" :label="t('emailAccount')" >
          <template #default="props">
            <div class="email-row">{{ props.row.email }}</div>
          </template>
        </el-table-column>
        <el-table-column width="55" label="" >
          <template #default>
            <div style="display: flex;">
              <Icon icon="fluent:person-20-regular" style="color: var(--el-text-color-primary)" width="20" height="20" color="var(--el-text-color-regular)" />
            </div>
          </template>
        </el-table-column>
      </el-table>
      <div class="contacts-bottom">
        <el-button type="default" v-if="contactTab === 'recent'" @click="deleteContact">{{t('clear')}}</el-button>
        <el-button type="primary" @click="chooseContact">{{t('selectContacts')}}</el-button>
      </div>
    </el-dialog>
  </div>
</template>
<script setup lang="ts">
import type {EmailRow, MailForm} from '@/types/email'
import tinyEditor from '@/components/tiny-editor/index.vue'
import {h, nextTick, onMounted, onUnmounted, reactive, ref, toRaw, computed, watch} from "vue";
import {Icon} from "@iconify/vue";
import {useUserStore} from "@/store/user";
import {emailSend} from "@/request/email";
import {contactList as fetchContactList, contactSuggest} from "@/request/contact";
import {replyAddresses} from '@/utils/mail-recipients'
import {isEmail} from "@/utils/verify-utils";
import {useAccountStore} from "@/store/account";
import {useEmailStore} from "@/store/email";
import {fileToBase64, formatBytes} from "@/utils/file-utils";
import {getIconByName} from "@/utils/icon-utils";
import sendPercent from "@/components/send-percent/index.vue"
import {escapeEmailText, sanitizeEmailHtml} from '@/utils/email-html'
import {toOssDomain} from "@/utils/convert";
import {formatDetailDate} from "@/utils/day";
import {useSettingStore} from "@/store/setting";
import {userDraftStore} from "@/store/draft";
import {useWriterStore} from "@/store/writer";
import db from "@/db/db";
import dayjs from "dayjs";
import {useI18n} from "vue-i18n";
import router from "@/router/index";
import {ElMessageBox} from "element-plus";
import {pruneStaleCurrentAccount} from "@/utils/saved-accounts";

type Contact = {email: string}
type Target = 'receive' | 'cc' | 'bcc'

defineExpose({
  open,
  openReply,
  openForward,
  openDraft,
  openTo,
  openWithAttachments
})

const {t} = useI18n()
const writerStore = useWriterStore();
const draftStore = userDraftStore()
const settingStore = useSettingStore()
const emailStore = useEmailStore();
const accountStore = useAccountStore()
const editor = ref<InstanceType<typeof tinyEditor> | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const userStore = useUserStore();
const show = ref(false);
const percent = ref(0)
let percentMessage: ReturnType<typeof ElMessage> | null = null
let sending = false
const defValue = ref('')
const contactsTabRef = ref<{
  getSelectionRows(): Contact[]
  toggleRowSelection(row: Contact): void
  clearSelection(): void
} | null>(null)
const showContacts = ref(false)
const contactTarget = ref('receive')
const showCc = ref(false)
const showBcc = ref(false)
// 键盘高度（visualViewport 方案）：viewport 的 interactive-widget=resizes-content
// 在用户手机浏览器上不生效（2026-11-21 实测底部按钮仍被键盘盖住），改用
// visualViewport 兜底——键盘弹起时 visualViewport 变矮、layout viewport 不变，
// 差值就是键盘高度；支持 resizes-content 的浏览器上两者同步变矮、差值为 0，
// 两套机制不冲突。阈值 100px：过滤浏览器底部工具栏显隐造成的小幅变化。
const keyboardHeight = ref(0)
function onVisualViewportResize() {
  const vv = window.visualViewport
  if (!vv) return
  const diff = window.innerHeight - vv.height
  keyboardHeight.value = diff > 100 ? diff : 0
}
const sendStyle = computed(() => keyboardHeight.value > 0 ? {height: `calc(100% - ${keyboardHeight.value}px)`} : undefined)
const ccInputRef = ref<{focus(): void} | null>(null)
const bccInputRef = ref<{focus(): void} | null>(null)
const mySelect = ref<{toggleMenu(): void} | null>(null)
const ccSelectRef = ref<{toggleMenu(): void} | null>(null)
const bccSelectRef = ref<{toggleMenu(): void} | null>(null)
const suggestOpen = { receive: false, cc: false, bcc: false }
const suggestSeq = { receive: 0, cc: 0, bcc: 0 }
const backReply = reactive({
  receiveEmail: [] as string[],
  subject: '',
  content: '',
  sendType: ''
})
const form = reactive<MailForm>({
  sendEmail: '',
  receiveEmail: [],
  ccEmail: [],
  bccEmail: [],
  accountId: -1,
  name: '',
  subject: '',
  content: '',
  sendType: '',
  manyType: 'together',
  text: '',
  emailId: 0,
  attachments: [],
  draftId: null,
})

const selectRecipientList = ref<{label: string; value: string}[]>([])
const ccSuggestList = ref<{label: string; value: string}[]>([])
const bccSuggestList = ref<{label: string; value: string}[]>([])
const suggestListMap = { receive: selectRecipientList, cc: ccSuggestList, bcc: bccSuggestList }
const suggestSelectMap = { receive: mySelect, cc: ccSelectRef, bcc: bccSelectRef }
const suggestFieldMap = { receive: 'receiveEmail', cc: 'ccEmail', bcc: 'bccEmail' } as const

const contacts = computed(() => writerStore.sendRecipientRecord.map(item => ({email: item})))

// 通讯录（服务端存的联系人）：只供选联系人弹窗的「通讯录」页展示；收件人联想走服务端 contactSuggest，不走这里
const contactTab = ref('book')
const bookContacts = ref<Contact[]>([])
let bookContactsLoaded = false
const dialogContacts = computed(() => contactTab.value === 'book' ? bookContacts.value : contacts.value)

async function loadBookContacts() {
  try {
    // 分页拉全：联系人超过 200 时一页装不下，循环拉到拉完；弹窗一次性展示，上限 1000 条
    const all: Contact[] = []
    let page = 1
    for (;;) {
      const data = await fetchContactList({page, size: 200})
      const list = data.list || []
      all.push(...list)
      if (list.length < 200 || all.length >= 1000) break
      page++
    }
    bookContacts.value = all.slice(0, 1000)
    bookContactsLoaded = true
  } catch {
    bookContacts.value = []
  }
}
const togetherSendLabel = computed(() => {
  if (form.sendType === 'reply') return t('reply')
  if (form.sendType === 'forward') return t('forward')
  return t('send')
})
const separateSendLabel = computed(() => {
  if (form.sendType === 'reply') return t('separateReply')
  if (form.sendType === 'forward') return t('separateForward')
  return t('separateSend')
})
const sendButtonLabel = computed(() => {
  if (form.manyType === 'divide') return separateSendLabel.value
  return togetherSendLabel.value
})

function clearCcBcc() {
  form.ccEmail = []
  form.bccEmail = []
  showCc.value = false
  showBcc.value = false
}

function selectSendMode(mode: MailForm['manyType']) {
  form.manyType = mode
  if (mode === 'divide') {
    clearCcBcc()
  }
}

function targetAddressKey() {
  if (contactTarget.value === 'cc') return 'ccEmail'
  if (contactTarget.value === 'bcc') return 'bccEmail'
  return 'receiveEmail'
}

async function openContacts(target = 'receive') {
  contactTarget.value = target
  contactTab.value = 'book'
  showContacts.value = true
  await loadBookContacts()
  nextTick(() => {
    form[targetAddressKey()].forEach(item => {
      if (dialogContacts.value.some(row => row.email === item)) {
        contactsTabRef.value?.toggleRowSelection({email: item});
      }
    })
  })
}

function deleteContact() {
  ElMessageBox.confirm(t('confirmDeletionOfContacts'), {
    confirmButtonText: t('confirm'),
    cancelButtonText: t('cancel'),
    type: 'warning'
  }).then(() => {
    const contactList = (contactsTabRef.value?.getSelectionRows() ?? []).map(item => item.email);
    const key = targetAddressKey()
    form[key] = form[key].filter(item => !contactList.includes(item));
    writerStore.sendRecipientRecord = writerStore.sendRecipientRecord.filter(item => !contactList.includes(item));
  })
}

function chooseContact() {

  const contactList = (contactsTabRef.value?.getSelectionRows() ?? []).map(item => item.email);
  const key = targetAddressKey()
  contactList.forEach(item => {
    if (!form[key].includes(item)) {
      form[key].push(item);
    }
  })

  // 最近联系人页：取消勾选的最近联系人同时从收件人里去掉（原有行为）；通讯录页不做反向删除
  if (contactTab.value === 'recent') {
    form[key] = form[key].filter(item => {
      return contactList.includes(item) || !writerStore.sendRecipientRecord.includes(item);
    });
  }

  showContacts.value = false
}

function clearSelectContact() {
  contactsTabRef.value?.clearSelection();
}

function toggleContactRow(row: Contact, column: {type: string}) {
  if (column?.type === 'selection') return
  contactsTabRef.value?.toggleRowSelection(row)
}

function toggleSuggest(target: Target) {
  suggestSelectMap[target].value?.toggleMenu()
}

function suggestStatusChange(target: Target, status: boolean) {
  suggestOpen[target] = status
}

function suggestChange(target: Target, value: string) {
  form[suggestFieldMap[target]].push(value)
}

async function updateSuggest(target: Target, value: string) {
  const field = suggestFieldMap[target]
  const seq = ++suggestSeq[target]
  // 通讯录优先：服务端按姓名/邮箱模糊匹配（不走本地缓存，联系人再多也搜得到），显示成「姓名 <邮箱>」
  let book: {label: string, value: string}[] = []
  if (value) {
    const matches = await contactSuggest(value).catch(() => [])
    if (seq !== suggestSeq[target]) return
    book = matches.filter(c => !form[field].includes(c.email)).slice(0, 10).map(c => ({label: c.name ? `${c.name} <${c.email}>` : c.email, value: c.email}))
  }
  const recent = writerStore.sendRecipientRecord.filter(item => value && !form[field].includes(item) && item.startsWith(value)).map(email => ({label: email, value: email}))
  const seen = new Set<string>()
  const list = [...book, ...recent].filter(o => !seen.has(o.value) && !!seen.add(o.value)).slice(0, 10)
  suggestListMap[target].value = list

  if (!suggestOpen[target] && list.length > 0) {
    toggleSuggest(target)
  }

  if (suggestOpen[target] && list.length === 0) {
    toggleSuggest(target)
  }
}

function closeOpenSuggest() {
  for (const target of ['receive', 'cc', 'bcc'] as const) {
    if (suggestOpen[target]) toggleSuggest(target)
  }
}

function addAddressTag(list: string[], val: string | string[]) {
  const emails = Array.from(new Set(
      String(val).split(/[,，]/).map(item => item.trim()).filter(item => item)
  ));

  list.splice(list.length - 1, 1)

  let has = false
  emails.forEach(email => {
    if (isEmail(email) && !list.includes(email)) {
      list.push(email)
      has = true
    }
  })
  return has
}

function addTagChange(val: string | string[]) {
  if (addAddressTag(form.receiveEmail, val) && suggestOpen.receive) toggleSuggest('receive')
}

function addCcTag(val: string | string[]) {
  if (addAddressTag(form.ccEmail, val) && suggestOpen.cc) toggleSuggest('cc')
}

function addBccTag(val: string | string[]) {
  if (addAddressTag(form.bccEmail, val) && suggestOpen.bcc) toggleSuggest('bcc')
}

function toggleCcBcc() {
  // 一个开关同时管抄送和密送两行：都没展开就一起展开；已展开就收起空行，有收件人的行留着
  if (showCc.value || showBcc.value) {
    hideEmptyCcBcc()
  } else {
    showCc.value = true
    showBcc.value = true
  }
}

function hideEmptyCcBcc() {
  if (showCc.value && form.ccEmail.length === 0) {
    showCc.value = false
  }
  if (showBcc.value && form.bccEmail.length === 0) {
    showBcc.value = false
  }
}

function clearContent() {
  hideEmptyCcBcc()
  ElMessageBox.confirm(t('clearContentConfirm'), {
    confirmButtonText: t('confirm'),
    cancelButtonText: t('cancel'),
    type: 'warning'
  }).then(() => {
    resetForm()
  })

}

function delAtt(index: number) {
  form.attachments.splice(index, 1);
}

function chooseFile() {
  hideEmptyCcBcc()
  fileInputRef.value?.click()
}

async function onFilesSelected(e: Event) {
  // e.target.files 是活的 FileList，先拷成数组再清空 input，否则清空后列表也跟着空了
  const input = e.target as HTMLInputElement
  const fileList = Array.from(input.files || []);
  input.value = '';
  for (const file of fileList) {
    const size = file.size
    // 单个附件上限 100MB：Worker 内存只有 128MB，超大附件加密/解密会 OOM；
    // 超限直接跳过（转 base64 之前就拦，不浪费时间与内存），后端 saveSendAtt 还有一道同样的校验
    if (size > 100 * 1024 * 1024) {
      ElMessage({ message: t('attTooLarge'), type: 'error', plain: true })
      continue
    }
    const filename = file.name
    const contentType = file.type
    const content = await fileToBase64(file)
    form.attachments.push({content, filename, size, contentType})
  }
}

function notifySendFailure({code, message}: {code: number; message: string}) {
  ElNotification({
    title: t('sendFailMsg'),
    type: code === 403 ? 'warning' : 'error',
    message: h('span', {style: 'color: teal'}, message),
    position: 'bottom-right'
  })
}

async function sendEmail() {
  if (!userStore.canSendEmail) {
    notifySendFailure({code: 403, message: t('noSendPermission')})
    return
  }
  hideEmptyCcBcc()

  if (form.receiveEmail.length === 0) {
    ElMessage({
      message: t('emptyRecipientMsg'),
      type: 'error',
      plain: true,
    })
    return
  }

  if (!form.subject) {
    ElMessage({
      message: t('emptySubjectMsg'),
      type: 'error',
      plain: true,
    })
    return
  }

  form.content = (editor.value?.getContent() ?? '');

  if (!form.content) {
    ElMessage({
      message: t('emptyContentMsg'),
      type: 'error',
      plain: true,
    })
    return
  }

  if (sending) {
    ElMessage({
      message: t('sendingErrorMsg'),
      type: 'error',
      plain: true,
    })
    return
  }

  percentMessage = ElMessage({
    message: () => h(sendPercent, {value: percent.value, desc: t('sending')}),
    dangerouslyUseHTMLString: true,
    plain: true,
    duration: 0,
    customClass: 'message-bottom'
  })

  sending = true

  show.value = false

  emailSend(form, (e) => {
    if (e.total) percent.value = Math.round((e.loaded * 98) / e.total)
  }).then(result => {
    const emailList = Array.isArray(result) ? result : result.emails
    const email = emailList[0]
    emailList.forEach(item => {
      emailStore.sendScroll?.addItem(item)
    })

    userStore.refreshUserInfo();
    addRecipientRecord();

    if (!Array.isArray(result) && result.failedRecipients?.length) {
      form.receiveEmail = result.failedRecipients
      show.value = true
      ElNotification({
        title: t('partialSendMsg', {count: emailList.length, failed: result.failedRecipients.length}),
        type: 'warning',
        message: result.error,
        position: 'bottom-right'
      })
      return
    }

    ElNotification({
      title: t('sendSuccessMsg'),
      type: "success",
      message: h('span', {style: 'color: teal'}, email.subject ?? ''),
      position: 'bottom-right'
    })

    if (form.draftId) {
      // 发送成功删掉自动存的草稿：直删 IndexedDB，setDraft 只在草稿箱页面挂载时才生效
      const sentDraftId = form.draftId
      db.value?.draft.delete(sentDraftId).catch(() => {})
      db.value?.att.delete(sentDraftId).catch(() => {})
      draftStore.refreshList++
      form.subject = ''
      form.content = ''
      form.receiveEmail = []
      draftStore.setDraft = {...toRaw(form)}
    }

    show.value = false
    resetForm();
  }).catch((e) => {
    notifySendFailure(e)
    if (e.code === 401) {
      localStorage.removeItem('token');
      pruneStaleCurrentAccount();
      router.replace('/login');
    }
    show.value = true
    addRecipientRecord();
  }).finally(() => {
    percentMessage?.close()
    percent.value = 0
    sending = false
  })
}

function addRecipientRecord() {
  const seen = new Set<string>()
  const addresses: string[] = []
  for (const email of [...form.receiveEmail, ...form.ccEmail, ...form.bccEmail]) {
    const key = String(email).trim().toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    addresses.push(email)
  }

  writerStore.sendRecipientRecord = writerStore.sendRecipientRecord.filter(
      email => !seen.has(String(email).trim().toLowerCase())
  );

  writerStore.sendRecipientRecord.unshift(...addresses);
  writerStore.sendRecipientRecord = writerStore.sendRecipientRecord.slice(0, 500);
}

function resetForm() {
  if (autoSaveTimer) clearTimeout(autoSaveTimer)
  form.receiveEmail = []
  form.ccEmail = []
  form.bccEmail = []
  showCc.value = false
  showBcc.value = false
  form.subject = ''
  form.content = ''
  form.manyType = 'together'
  form.attachments = []
  form.sendType = ''
  form.emailId = 0
  form.draftId = null
  autoSavedDraft = false
  backReply.content = ''
  backReply.subject = ''
  backReply.receiveEmail = []
  backReply.sendType = ''
  editor.value?.clearEditor()
}

function change(content: string, text: string) {
  form.content = content;
  form.text = text
}

// 草稿自动保存：停笔 2 秒后悄悄存进草稿箱，意外退出（返回键、切后台被杀、闪退）回来草稿还在
// 直写 IndexedDB，不走 draftStore.setDraft——那个 watcher 在草稿箱页面才挂载，收件箱写信走不到
let autoSaveTimer: number | null = null
// 自动保存是否触发过：触发过说明草稿是自动存的，关窗时仍弹确认让用户选保留还是丢弃
// （用户 2026-11-21 要求保留弹窗）；没触发过的已有草稿走原版静默保存
let autoSavedDraft = false
// 打开已有草稿时填表会触发一次自动保存 watcher，置 true 让 watcher 跳过这一次
// （否则打开草稿看一眼就关也要弹确认）；watcher 消费后立即清掉
let suppressAutoSaveOnce = false

function hasDraftContent(content: string) {
  return !!(content || form.subject || form.receiveEmail.length > 0 || form.ccEmail.length > 0 || form.bccEmail.length > 0)
}

function isChangedFromBackReply(content: string) {
  if (backReply.sendType !== 'reply' && backReply.sendType !== 'forward') return true
  const subjectFlag = form.subject === backReply.subject
  const contentFlag = content === backReply.content
  const receiveFlag = form.receiveEmail.length === backReply.receiveEmail.length
      && form.receiveEmail.every((address, index) => address === backReply.receiveEmail[index])
  return !(subjectFlag && contentFlag && receiveFlag)
}

async function autoSaveDraft() {
  if (!show.value) return
  const database = db.value
  if (!database) return
  const content = editor.value?.getContent() ?? form.content
  if (!hasDraftContent(content) || !isChangedFromBackReply(content)) return
  const {draftId: _draftId, attachments: _attachments, ...formData} = {...toRaw(form), content}
  try {
    if (form.draftId) {
      await database.draft.update(form.draftId, formData)
      await database.att.put({draftId: form.draftId, attachments: toRaw(form.attachments)})
    } else {
      const draftId = await database.draft.add({...formData, createTime: dayjs().utc().format('YYYY-MM-DD HH:mm:ss')})
      await database.att.add({draftId, attachments: toRaw(form.attachments)})
      if (!show.value) {
        // 保存完成前窗口已关闭（用户选了丢弃），删掉刚建的草稿，不留孤儿
        await database.draft.delete(draftId)
        await database.att.delete(draftId)
        return
      }
      form.draftId = draftId
    }
    autoSavedDraft = true
    draftStore.refreshList++
  } catch (e) {
    console.warn('auto save draft failed', e)
  }
}

function scheduleAutoSave() {
  if (autoSaveTimer) clearTimeout(autoSaveTimer)
  autoSaveTimer = window.setTimeout(autoSaveDraft, 2000)
}

watch(() => [form.subject, form.content, form.receiveEmail, form.ccEmail, form.bccEmail, form.attachments], () => {
  if (suppressAutoSaveOnce) { suppressAutoSaveOnce = false; return }
  if (show.value) scheduleAutoSave()
}, {deep: true})

// 返回键：写信窗是覆盖层、没进浏览器历史，按返回会直接退出网站
// （2026-11-21 用户反馈，复现确认）。用 history 占位法拦截一次返回：
// 打开写信窗时 push 一条占位记录，按返回时 popstate 触发，走正常 close()
//（有内容时弹存草稿确认）；界面内关窗时把占位记录吃掉，免得下次按返回没反应。
// 不分设备都推（2026-11-21 batch 55：原来只在触屏推，但 finePointer 靠
// (pointer: fine) 判断，用户手机上可能判错导致占位没推、按返回直接退出；
// 桌面上按返回先关写信窗也是合理行为）。pushState 必须合并现有
// history.state 再写（同勾选模式的道理）。
let writeHistoryPushed = false
let ignoringWritePopstate = false
function onWritePopstate() {
  if (ignoringWritePopstate) {
    ignoringWritePopstate = false
    return
  }
  if (!writeHistoryPushed) return
  writeHistoryPushed = false
  // 编辑器弹窗/全屏开着时，先关它、不关写信窗；占位已被 popstate 吃掉，补推一条
  if (editor.value?.closeTopDialog()) {
    history.pushState({ ...history.state, cloudMailWrite: true }, '')
    writeHistoryPushed = true
    return
  }
  close()
}

// 写信窗打开时初始化编辑器（首次打开时）：编辑器在隐藏状态初始化，
// 尺寸计算会按 0 宽算错；可见后再初始化才正确
watch(() => show.value, (visible) => {
  if (!visible) {
    keyboardHeight.value = 0
    if (writeHistoryPushed) {
      // 界面内已关窗：把占位记录吃掉，免得下次按返回没反应
      writeHistoryPushed = false
      ignoringWritePopstate = true
      history.back()
    }
    return
  }
  if (!writeHistoryPushed) {
    history.pushState({ ...history.state, cloudMailWrite: true }, '')
    writeHistoryPushed = true
  }
  nextTick(() => {
    editor.value?.ensureInit()
  })
})

function focusChange() {
  closeOpenSuggest()
  hideEmptyCcBcc()
}

function openForward(email: EmailRow) {
  resetForm();

  email.subject = email.subject || ''

  form.subject = (
      email.subject.startsWith('Fw:') ||
      email.subject.startsWith('Fw：') ||
      email.subject.startsWith('转发：') ||
      email.subject.startsWith('转发:')) ? email.subject : 'Fw: ' + email.subject
  form.sendType = 'forward'

  defValue.value = ''

  setTimeout(() => {
    defValue.value = quotedBody(email)
    open()

    nextTick(() => {
      // 等编辑器就绪后再抓：延迟初始化下此时内容还未被 TinyMCE 规范化，
      // 抓原始字符串会导致 close() 比对恒不等
      editor.value?.whenReady(() => {
        backReply.content = editor.value?.getContent() ?? ''
        backReply.subject = form.subject
        backReply.receiveEmail = [...form.receiveEmail]
        backReply.sendType = form.sendType
      })
    })

  });
}

function openTo(email: string) {
  resetForm();
  form.receiveEmail.push(email)
  open()
}

function openReply(email: EmailRow) {
  resetForm();

  email.subject = email.subject || ''

  form.receiveEmail = replyAddresses(email)
  form.subject = (
      email.subject.startsWith('Re:') ||
      email.subject.startsWith('Re：') ||
      email.subject.startsWith('回复：') ||
      email.subject.startsWith('回复:')) ? email.subject : 'Re: ' + email.subject
  form.sendType = 'reply'
  form.emailId = email.emailId

  defValue.value = ''

  setTimeout(() => {
    defValue.value = `
    <div></div>
    <div>
    <br>
        ${formatDetailDate(email.createTime)} ${escapeEmailText(email.name)} &lt;${escapeEmailText(email.sendEmail)}&gt; ${t('wrote')}:
    </div>
    <blockquote class="mceNonEditable" style="margin: 0 0 0 0.8ex;border-left: 1px solid rgb(204,204,204);padding-left: 1ex;">
      <article>
          ${quotedBody(email)}
      </article>
    </blockquote>`
    open()

    nextTick(() => {
      // 等编辑器就绪后再抓：延迟初始化下此时内容还未被 TinyMCE 规范化，
      // 抓原始字符串会导致 close() 比对恒不等
      editor.value?.whenReady(() => {
        backReply.content = editor.value?.getContent() ?? ''
        backReply.subject = form.subject
        backReply.receiveEmail = [...form.receiveEmail]
        backReply.sendType = form.sendType
      })
    })
  })

}

function quotedBody(email: EmailRow) {
  if (!email.content) {
    return `<pre style="font-family: inherit;word-break: break-word;white-space: pre-wrap;margin: 0">${escapeEmailText(email.text)}</pre>`
  }
  const domain = toOssDomain(settingStore.settings.r2Domain)
  return sanitizeEmailHtml(email.content.replace(/{{domain}}/g, domain + '/'))
}

function openWithAttachments(files: MailForm['attachments']) {
  resetForm();
  form.attachments = files || []
  open()
}

function open() {
  if (!accountStore.currentAccount?.email) {
    if (!userStore.user) return
    form.sendEmail = userStore.user.email;
    form.accountId = userStore.user.account.accountId;
    form.name = userStore.user.name ?? '';
  } else {
    form.sendEmail = accountStore.currentAccount.email;
    form.accountId = accountStore.currentAccount.accountId;
    form.name = accountStore.currentAccount.name ?? '';
  }
  show.value = true;
  editor.value?.focus()
}

function openDraft(draft: MailForm) {
  suppressAutoSaveOnce = true
  Object.assign(form, {...draft, manyType: draft.manyType || 'together'})
  form.ccEmail = draft.ccEmail || []
  form.bccEmail = draft.bccEmail || []
  if (form.manyType === 'divide') {
    clearCcBcc()
  }
  showCc.value = form.ccEmail.length > 0
  showBcc.value = form.bccEmail.length > 0
  defValue.value = ''
  setTimeout(() => defValue.value = form.content)
  show.value = true;
  editor.value?.focus()
}

const handleKeyDown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    close()
  }
};

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('popstate', onWritePopstate);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', onVisualViewportResize);
  }
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown);
  window.removeEventListener('popstate', onWritePopstate);
  if (window.visualViewport) {
    window.visualViewport.removeEventListener('resize', onVisualViewportResize);
  }
});

function close() {

  closeOpenSuggest();

  if (!form.content) {
    form.content = (editor.value?.getContent() ?? '');
  }

  // 打开的已有草稿且没改过（自动保存没触发过）：静默保存，原版行为。
  // 自动保存过的草稿：仍弹确认，让用户选保留还是丢弃（用户要求保留弹窗）
  if (form.draftId && !autoSavedDraft) {
    draftStore.setDraft = {...toRaw(form)}
    show.value = false
    resetForm()
    return;
  }

  if (!(form.content || form.subject || form.receiveEmail.length > 0 || form.ccEmail.length > 0 || form.bccEmail.length > 0)) {
    show.value = false
    resetForm()
    return;
  }

  if (backReply.sendType === 'reply' || backReply.sendType === 'forward') {
    let subjectFlag = form.subject === backReply.subject
    let contentFlag = (editor.value?.getContent() ?? '') === backReply.content
    const receiveFlag = form.receiveEmail.length === backReply.receiveEmail.length
        && form.receiveEmail.every((address, index) => address === backReply.receiveEmail[index])
    if (subjectFlag && contentFlag && receiveFlag) {
      resetForm();
      close()
      return;
    }
  }

  ElMessageBox.confirm(t('saveDraftConfirm'), {
    confirmButtonText: t('confirm'),
    cancelButtonText: t('cancel'),
    type: 'warning',
    distinguishCancelAndClose: true
  }).then(async () => {
    const database = db.value
    if (!database) return
    const {draftId: existingId, attachments, ...formData} = toRaw(form)
    const createTime = dayjs().utc().format('YYYY-MM-DD HH:mm:ss')
    if (existingId) {
      // 自动保存已建过行：就地更新，不另建重复草稿
      await database.draft.update(existingId, {...formData, createTime})
      await database.att.put({draftId: existingId, attachments: toRaw(form.attachments)})
    } else {
      const draftId = await database.draft.add({...formData, createTime})
      await database.att.add({draftId, attachments: toRaw(form.attachments)})
    }
    draftStore.refreshList++
    show.value = false
    await nextTick(() => {
      resetForm()
    })
  }).catch(async (action) => {
    if (action === 'cancel') {
      // 用户选了丢弃：自动存的草稿一起删掉，不留
      if (form.draftId) {
        const discardedId = form.draftId
        try {
          await db.value?.draft.delete(discardedId)
          await db.value?.att.delete(discardedId)
          draftStore.refreshList++
        } catch (e) {
          console.warn('delete discarded draft failed', e)
        }
      }
      show.value = false
      resetForm()
    } else if (show.value && !writeHistoryPushed) {
      // 点 X / 按 Esc 关确认框：窗还开着，占位已被 popstate 吃掉，补推一条，
      // 否则再按返回会退到上一页
      history.pushState({ ...history.state, cloudMailWrite: true }, '')
      writeHistoryPushed = true
    }
  })

}

</script>
<style>
.write-select .el-select-dropdown__list {
  padding: 4px 4px !important;
}
.write-select .el-select-dropdown__item {
  padding: 0 10px 0 10px;
}

.write-select .el-select-dropdown {
  min-width: 0 !important;
}
</style>
<style scoped lang="scss">
.send {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;

  .write-box {
    background: var(--el-bg-color);
    width: min(1367px, calc(100% - 80px));
    box-shadow: var(--el-box-shadow-light);
    border: 1px solid var(--el-border-color-light);
    transition: var(--el-transition-duration);
    padding: 15px;
    border-radius: 8px;
    display: grid;
    grid-template-rows: auto 1fr;
    overflow: hidden;
    @media (max-width: 1024px) {
      width: 100%;
      height: 100%;
      border-radius: 0;
      border: 0;
      padding-top: 10px;
    }

    @media (min-width: 1025px) {
      height: min(800px, calc(100vh - 60px));
    }

    .title {
      display: flex;
      justify-content: space-between;
      .title-left {
        align-items: center;
        display: grid;
        grid-template-columns: auto auto auto 1fr;
      }

      .title-text {
      }

      .sender {
        margin-left: 8px;
      }

      .sender-name {
        margin-left: 8px;
        font-weight: bold;
      }

      .send-email {
        color: var(--secondary-text-color);
        margin-left: 5px;
        white-space: nowrap;
        text-overflow: ellipsis;
        overflow: hidden;
      }


      div {
        display: flex;
        align-items: center;
      }
    }

    .close-btn {
      background: transparent;
      border: none;
      padding: 0;
      cursor: pointer;
      display: flex;
      align-items: center;
      color: inherit;
    }

    .container {
      height: 100%;
      display: grid;
      grid-template-rows: auto auto 1fr auto;
      gap: 5px;

      .address-fields {
        display: grid;
      }

      :deep(.el-input-tag) {
        padding-right: 0;
        padding-left: 0;
      }

      :deep(.el-input-tag__suffix) {
        padding-right: 5px;
      }
      :deep(.el-input-tag__prefix) {
        padding-left: 5px;
      }

      :deep(.el-input__wrapper) {
        padding-left: 5px;
        padding-right: 5px;
      }

      :deep(.el-input-tag),
      :deep(.el-input__wrapper),
      :deep(.el-input-tag.is-focused),
      :deep(.el-input-tag.is-hovering),
      :deep(.el-input-tag:hover),
      :deep(.el-input__wrapper.is-focus),
      :deep(.el-input__wrapper:hover) {
        box-shadow: none;
        border-radius: 0;
        border-bottom: 1px solid var(--el-border-color-lighter);
      }

      .address-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-right: 3px;
      }

      .address-toggle {
        border: none;
        background: transparent;
        padding: 0;
        color: var(--regular-text-color);
        font-size: 13px;
        font-weight: 600;
        line-height: 1;
        cursor: pointer;

        &:hover,
        &:focus {
          color: var(--regular-text-color);
        }
      }

      .item-title {
      }

      .button-item {
        display: grid;
        grid-template-columns: auto auto 1fr auto;

        @media (max-width: 767px) {
          /* 窄屏下附件列表放按钮上一行、一个一排竖向排列：
             按钮加文字后变宽，附件条夹在中间会被发送按钮盖住删除叉
             （用户 2026-11-21 截图，要求放按钮上一行、一排一排） */
          grid-template-columns: auto auto 1fr;

          .att-list {
            grid-column: 1 / -1;
            grid-row: 1;
            grid-template-columns: 1fr;
            padding-left: 0;
            padding-right: 0;
            margin-bottom: 8px;
          }

          .att-add {
            grid-column: 1;
            grid-row: 2;
          }

          .att-clear {
            grid-column: 2;
            grid-row: 2;
          }

          .send-wrap {
            grid-column: 3;
            grid-row: 2;
            justify-self: end;
          }
        }

        /* 附件/清空共用样式（用户 2026-11-21 要求统一 + 按压反馈）：
           圆角 + 内边距，按下去有底色 + 缩放，不再像个平面；
           hover 只在能悬停的设备上生效（触屏 :hover 会粘住） */
        .att-add, .att-clear {
          cursor: pointer;
          background: transparent;
          border: none;
          padding: 6px 8px;
          border-radius: 6px;
          display: flex;
          align-items: center;
          gap: 4px;
          font-size: 13px;
          white-space: nowrap;
          color: inherit;
          transition: background-color 0.15s, transform 0.1s;
        }

        @media (hover: hover) {
          .att-add:hover, .att-clear:hover {
            background: var(--el-fill-color-light);
          }
        }

        .att-add:active, .att-clear:active {
          background: var(--el-fill-color);
          transform: scale(0.95);
        }

        .att-clear {
          margin-left: 12px;
        }

        .att-list {
          display: grid;
          gap: 5px;
          grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
          padding-left: 10px;
          padding-right: 10px;
          max-height: 110px;
          overflow-y: auto;
          @media (max-width: 450px) {
            grid-template-columns: 1fr;
          }

          .att-item {
            display: grid;
            grid-template-columns: auto 1fr auto auto;
            gap: 5px;
            height: 32px;
            font-size: 14px;
            padding: 4px 5px;
            background: var(--light-ill);
            border-radius: 4px;
            .att-filename {
              white-space: nowrap;
              text-overflow: ellipsis;
              overflow: hidden;
            }
          }
        }
      }
    }
  }

}

.email-row {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

:deep(.el-dialog) {
  width: 420px !important;
  @media (max-width: 460px) {
    width: calc(100% - 40px) !important;
    margin-right: 20px !important;
    margin-left: 20px !important;
  }
}

.contacts-bottom {
  display: flex;
  justify-content: end;
  margin-top: 10px;
}

.contacts-table :deep(.el-table__row) {
  cursor: pointer;
}

.add-contact {
  color: var(--regular-text-color)
}

.write-select {
  position: absolute;
  width: 300px;
  left: 60px;
  z-index: 0;
  opacity: 0;
  pointer-events: none;
}

.icon {
  cursor: pointer;
}
</style>
