<template>
  <div class="attachments-page" :class="{'with-accounts': admin && scope}" @scroll="onPageScroll">
    <div class="scope-wrap" :class="{fill: admin && !scope}" v-if="admin" v-show="!scope || !scopeCollapsed">
      <admin-scope ref="adminScopeRef" count-type="attachment" :all-label="$t('allAttachments')" @change="onScopeChange"/>
    </div>
    <div class="att-content" v-if="!admin || scope">
    <div class="att-header" v-if="!admin">
      <div class="att-tabs" v-if="!admin">
        <span class="att-tab" :class="{active: tab === 'all'}" @click="switchTab('all')">{{ $t('allAttachments') }}</span>
        <span class="tab-divider">|</span>
        <span class="att-tab" :class="{active: tab === 'fav'}" @click="switchTab('fav')">{{ $t('favoriteAttachments') }}</span>
      </div>
      <el-input v-model="keyword" :placeholder="$t('searchAttachments')" clearable class="att-search" :class="{'att-search-admin': admin}"
                @keyup.enter="onSearch" @clear="onSearch" @input="onKeywordInput">
        <template #prefix>
          <Icon icon="fluent:search-20-regular" width="16" height="16"/>
        </template>
      </el-input>
    </div>

    <div class="cat-tabs" v-if="isMobile">
      <span class="cat-tab" :class="{active: category === opt.value || (opt.value === 'media' && (category === 'image' || category === 'video'))}"
            v-for="opt in mobileCategoryTabs" :key="opt.value" @click="switchCategory(opt.value)">{{ opt.label }}</span>
    </div>

    <div class="att-actions" v-if="!isMobile || selected.length > 0">
      <span class="toolbar-btn" @click="reload()">
        <Icon icon="fluent:arrow-clockwise-20-regular" width="16" height="16"/>
        {{ $t('refresh') }}
      </span>
      <span class="toolbar-btn" :class="{disabled: selected.length === 0}" @click="selected.length && downloadSelected()">
        <Icon icon="fluent:arrow-download-20-regular" width="16" height="16"/>
        {{ $t('download') }}
      </span>
      <span class="toolbar-btn" :class="{disabled: selected.length === 0 || sending}" v-if="!admin"
            @click="selected.length && !sending && sendSelected()">
        <Icon icon="fluent:send-20-regular" width="16" height="16"/>
        {{ $t('send') }}
      </span>
      <span class="toolbar-btn" :class="{disabled: selected.length === 0}" v-if="!admin"
            @click="selected.length && starSelected()">
        <Icon icon="fluent:star-20-regular" width="16" height="16"/>
        {{ tab === 'fav' ? $t('unFavorite') : $t('favorite') }}
      </span>
      <span class="toolbar-btn" :class="{disabled: selected.length === 0}" @click="selected.length && deleteSelected()">
        <Icon icon="hugeicons:delete-02" width="16" height="16"/>
        {{ $t('deleted') }}
      </span>

      <el-input v-if="admin && !isMobile" v-model="keyword" :placeholder="$t('searchAttachments')" clearable
                class="att-search att-search-admin" @keyup.enter="onSearch" @clear="onSearch" @input="onKeywordInput">
        <template #prefix>
          <Icon icon="fluent:search-20-regular" width="16" height="16"/>
        </template>
      </el-input>
      <el-select v-if="admin && !isMobile" v-model="sortBy" class="att-sort" @change="reload">
        <el-option :label="$t('sortLatest')" value="latest"/>
        <el-option :label="$t('sortSizeDesc')" value="sizeDesc"/>
        <el-option :label="$t('sortSizeAsc')" value="sizeAsc"/>
      </el-select>
      <el-select v-model="category" class="att-filter" :class="{'att-filter-admin': admin}" @change="reload" v-if="!isMobile">
        <el-option v-for="opt in categoryOptions" :key="opt.value" :label="opt.label" :value="opt.value"/>
      </el-select>
      <el-tooltip v-if="admin && scope" effect="dark" :hide-after="0" :content="$t('toggleAccountPanel')">
        <Icon class="att-account-toggle" width="16" height="16" icon="akar-icons:dot-grid-fill"
              @click="toggleScopeCollapsed"/>
      </el-tooltip>
    </div>

    <div class="att-list-wrap">
      <!-- 加载遮罩：跟用户/角色/操作记录页同一个四点加载图标，居中覆盖列表区（2026-11-21 统一） -->
      <div class="loading" :class="loading ? 'loading-show' : 'loading-hide'"
           :style="!loaded ? 'background: transparent' : ''">
        <Loading/>
      </div>
      <el-table :data="list" @selection-change="onSelectionChange" @row-contextmenu="onRowContextMenu"
                :empty-text="loaded ? $t('noAttachments') : ' '" class="att-table" v-if="!isMobile">
        <el-table-column type="selection" width="40"/>
        <el-table-column :label="$t('fileName')" :min-width="isMobile ? 150 : 240">
          <template #default="{row}">
            <div class="file-cell" @click="previewAttachment(row)">
              <Icon v-bind="getIconByName(row.filename)"/>
              <span class="file-name">{{ row.filename || $t('unnamedAttachment') }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column width="44" v-if="!admin">
          <template #default="{row}">
            <Icon v-if="row.isStar" icon="fluent-color:star-16" width="20" height="20"
                  class="star-icon" @click="toggleStar(row)"/>
            <Icon v-else icon="fluent:star-20-regular" width="20" height="20"
                  class="star-icon" @click="toggleStar(row)"/>
          </template>
        </el-table-column>
        <el-table-column :label="$t('fileSize')" width="100">
          <template #default="{row}">{{ formatBytes(row.size) }}</template>
        </el-table-column>
        <el-table-column :label="$t('ownerEmail')" width="190" show-overflow-tooltip v-if="admin && !isMobile && !scope?.accountId">
          <template #default="{row}">{{ row.ownerEmail }}</template>
        </el-table-column>
        <el-table-column :label="$t('sender')" width="190" show-overflow-tooltip v-if="!isMobile">
          <template #default="{row}">{{ row.senderName || row.sendEmail }}</template>
        </el-table-column>
        <el-table-column :label="$t('subject')" min-width="200" show-overflow-tooltip v-if="!isMobile">
          <template #default="{row}">
            <span v-if="admin">{{ row.subject }}</span>
            <span v-else class="subject-cell" @click="jumpToEmail(row)">{{ row.subject }}</span>
          </template>
        </el-table-column>
      </el-table>

      <div class="att-cards" v-else>
        <div v-if="list.length === 0 && !loading" class="att-empty">{{ $t('noAttachments') }}</div>
        <div class="att-card" :class="{selected: isSelected(row)}" v-for="row in list" :key="row.attId"
             @click="previewAttachment(row)" @contextmenu="onCardContextMenu($event, row)">
          <div class="card-icon" :class="{checked: isSelected(row)}" @click.stop="toggleSelect(row)">
            <Icon v-if="!isSelected(row)" v-bind="getIconByName(row.filename)"/>
            <Icon v-else icon="fluent:checkmark-20-regular" width="22" height="22" color="#fff"/>
          </div>
          <div class="card-body">
            <div class="card-name">{{ row.filename || $t('unnamedAttachment') }}</div>
            <div class="card-meta">{{ formatBytes(row.size) }} · {{ formatCardDate(row.createTime) }}</div>
            <div class="card-sub" v-if="cardSub(row)" @click.stop="!admin && jumpToEmail(row)">{{ cardSub(row) }}</div>
          </div>
          <Icon v-if="!admin" :icon="row.isStar ? 'fluent-color:star-16' : 'fluent:star-20-regular'"
                width="20" height="20" class="card-star" @click.stop="toggleStar(row)"/>
        </div>
      </div>

      <div v-if="loadingMore" class="att-more">{{ $t('loadingMore') }}</div>
      <div v-else-if="noMore && list.length > 0" class="att-more">{{ $t('noMoreData') }}</div>
    </div>
    </div>
    <delete-notify-dialog v-model="notifyDialog.visible" :message="notifyDialog.message"
                          :show-notify="notifyDialog.showNotify" show-with-email
                          @confirm="onNotifyDialogConfirm"/>
    <div v-if="ctxMenu.visible" class="att-ctx-menu" :style="{left: ctxMenu.x + 'px', top: ctxMenu.y + 'px'}"
         @click.stop>
      <div class="att-ctx-item" @click="ctxAction('preview')">{{ $t('preview') }}</div>
      <div class="att-ctx-item" @click="ctxAction('download')">{{ $t('download') }}</div>
      <div class="att-ctx-item" v-if="!admin" @click="ctxAction('star')">{{ ctxMenu.row?.isStar ? $t('unFavorite') : $t('favorite') }}</div>
      <div class="att-ctx-item danger" @click="ctxAction('delete')">{{ $t('deleted') }}</div>
    </div>
    <att-previewer ref="previewerRef" @star-toggled="onPreviewerStarToggled"/>

  </div>
</template>

<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, reactive, ref, watch} from "vue";
import {useI18n} from "vue-i18n";
import {ElMessage, ElMessageBox} from "element-plus";
import {Icon} from "@iconify/vue";
import deleteNotifyDialog from "@/components/delete-notify-dialog/index.vue";
import attPreviewer from "@/components/att-previewer/index.vue";
import adminScope from "@/components/admin-scope/index.vue";
import Loading from "@/components/loading/index.vue";
import {attList, attAllList, attStar, attDelete, type AttDeleteOptions} from "@/request/att";
import type {AttListItemVo} from "@entity/vo/att";
import type {AdminUserRow} from "@/request/all-email";
import type {MailForm} from "@/types/email";
import {useAttSearchStore} from "@/store/att-search";
import {toUtc} from "@/utils/day.js";
import {isAdminDelNotifyEnabled} from "@/utils/admin-notify";
import {emailInfo} from "@/request/email.js";
import {formatBytes, fileToBase64} from "@/utils/file-utils.js";
import {getIconByName} from "@/utils/icon-utils.js";
import {cvtR2Url} from "@/utils/convert.js";
import {tzDayjs} from "@/utils/day.js";
import {useEmailStore} from "@/store/email.js";
import {useSettingStore} from "@/store/setting.js";
import {useUserStore} from "@/store/user.js";
import {useUiStore} from "@/store/ui.js";
import router from "@/router/index.js";

const {t} = useI18n()
const emailStore = useEmailStore()
const settingStore = useSettingStore()
const userStore = useUserStore()
const uiStore = useUiStore()
const attSearchStore = useAttSearchStore()
const adminScopeRef = ref<InstanceType<typeof adminScope> | null>(null)

// 顶栏「搜索附件」面板提交后：同步搜索条件；管理区还在用户列表时先进入全部附件再搜
const searchType = ref('filename')
const searchStart = ref('')
const searchEnd = ref('')
watch(() => attSearchStore.seq, () => {
  const p = attSearchStore.searchParams
  keyword.value = p.text
  searchType.value = p.type
  category.value = p.category
  searchStart.value = p.startDate
  searchEnd.value = p.endDate
  if (admin.value && !scope.value) {
    keepSearchOnScopeChange = true
    adminScopeRef.value?.enterAll()
  } else {
    reload()
  }
})

// admin=true 时为管理区的全部附件：全站所有用户，无收藏/发送，主题不可跳转
const props = defineProps({
  admin: {type: Boolean, default: false}
})
const admin = computed(() => props.admin)

// 管理区下钻范围：null = 还在用户列表；{user, accountId} = 选中用户/邮箱（accountId 0 = 全部）
const scope = ref<{user: AdminUserRow | null; accountId: number} | null>(null)
const scopeCollapsed = ref(window.innerWidth <= 767 ? localStorage.getItem('adminScopeCollapsedMobile') !== '0' : localStorage.getItem('adminScopeCollapsed') === '1')

function toggleScopeCollapsed() {
  scopeCollapsed.value = !scopeCollapsed.value
  localStorage.setItem(window.innerWidth <= 767 ? 'adminScopeCollapsedMobile' : 'adminScopeCollapsed', scopeCollapsed.value ? '1' : '0')
}

let keepSearchOnScopeChange = false

function onScopeChange(next: {user: AdminUserRow | null; accountId: number} | null) {
  scope.value = next
  selected.value = []
  // 手动切换用户/邮箱时清掉顶栏搜索条件，避免旧条件把列表过滤空
  if (!keepSearchOnScopeChange) {
    keyword.value = ''
    searchType.value = 'filename'
    searchStart.value = ''
    searchEnd.value = ''
    category.value = 'all'
    attSearchStore.searchParams.text = ''
    attSearchStore.searchParams.type = 'filename'
    attSearchStore.searchParams.category = 'all'
    attSearchStore.searchParams.startDate = ''
    attSearchStore.searchParams.endDate = ''
  }
  keepSearchOnScopeChange = false
  if (next) reload()
}


const tab = ref('all')
const keyword = ref('')
const category = ref('all')
const sortBy = ref('latest')
const list = ref<AttListItemVo[]>([])
const total = ref(0)
const loading = ref(true)
const loaded = ref(false)
const loadingMore = ref(false)
const noMore = ref(false)
const sending = ref(false)
const selected = ref<AttListItemVo[]>([])

const params = reactive({
  num: 1,
  size: 20,
})

const categoryOptions = computed(() => [
  {value: 'all', label: t('allTypes')},
  {value: 'image', label: t('imageType')},
  {value: 'doc', label: t('docType')},
  {value: 'audio', label: t('audioType')},
  {value: 'video', label: t('videoType')},
  {value: 'archive', label: t('archiveType')},
  {value: 'other', label: t('otherType')},
])

// 手机端分类标签：图片与视频合并为一个 tab
const mobileCategoryTabs = computed(() => [
  {value: 'all', label: t('all')},
  {value: 'media', label: t('mediaType')},
  {value: 'audio', label: t('audioType')},
  {value: 'doc', label: t('docType')},
  {value: 'archive', label: t('archiveType')},
  {value: 'other', label: t('otherType')},
])

function switchCategory(value: string) {
  if (category.value === value) return
  category.value = value
  reload()
}

onMounted(() => {
  document.addEventListener('click', hideCtxMenu)
  document.addEventListener('scroll', hideCtxMenu, true)
  if (!admin.value) fetchList()
  window.addEventListener('resize', handleResize)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', hideCtxMenu)
  document.removeEventListener('scroll', hideCtxMenu, true)
  window.removeEventListener('resize', handleResize)
})

// 手机端（≤767px）只保留勾选、文件名、收藏、大小四列，发件人/主题/所属邮箱隐藏
const isMobile = ref(window.innerWidth <= 767)

function handleResize() {
  isMobile.value = window.innerWidth <= 767
}

// 宽窄屏切换时清空勾选；切到手机端时把图片/视频单类归并到图片视频
watch(isMobile, (mobile) => {
  selected.value = []
  if (mobile && (category.value === 'image' || category.value === 'video')) {
    category.value = 'media'
    reload()
  }
})

// ---- 手机端卡片列表 ----
function isSelected(row: AttListItemVo) {
  return selected.value.some(item => item.attId === row.attId)
}

function toggleSelect(row: AttListItemVo) {
  if (isSelected(row)) {
    selected.value = selected.value.filter(item => item.attId !== row.attId)
  } else {
    selected.value = [...selected.value, row]
  }
}

// 卡片第二行日期：库里存的是 UTC 时间，转本地后显示「M月D日」，往年加年份
function formatCardDate(createTime: string) {
  if (!createTime) return ''
  const d = tzDayjs(createTime)
  if (!d.isValid()) return ''
  const md = d.format('M月D日')
  return d.year() === tzDayjs().year() ? md : `${d.year()}年${md}`
}

// 卡片第三行：主题 | 发件人（管理区显示主题 | 所属邮箱）
function cardSub(row: AttListItemVo) {
  const who = admin.value ? row.ownerEmail : (row.senderName || row.sendEmail)
  return [row.subject, who].filter(Boolean).join(' | ')
}

function fetchList(append = false, silent = false) {
  if (append) {
    loadingMore.value = true
  } else if (!silent) {
    loading.value = true
    noMore.value = false
  }
  const fetcher = admin.value ? attAllList : attList
  fetcher({
    num: params.num,
    size: params.size,
    keyword: keyword.value,
    searchType: searchType.value,
    startDate: searchStart.value,
    endDate: searchEnd.value,
    category: category.value,
    star: tab.value === 'fav' ? 1 : 0,
    accountId: admin.value ? (scope.value?.accountId || 0) : 0,
    sort: sortBy.value,
  }).then(data => {
    const rows = data.list || []
    total.value = data.total || 0
    list.value = append ? [...list.value, ...rows] : rows
    noMore.value = list.value.length >= total.value
  }).finally(() => {
    loading.value = false
    loadingMore.value = false
    loaded.value = true
  })
}

// 无限滚动：滑到底部自动加载下一页（手机端与桌面端通用）
function onPageScroll(e: Event) {
  if (loading.value || loadingMore.value || noMore.value) return
  const el = e.target as HTMLElement
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 120) {
    params.num += 1
    fetchList(true)
  }
}

function reload(silent = false) {
  params.num = 1
  // 搜索/切分类后列表整体替换，旧勾选可能残留已不在列表里的行，先清空（与 switchTab 一致）
  selected.value = []
  fetchList(false, silent)
}

function switchTab(next: string) {
  if (tab.value === next) return
  tab.value = next
  selected.value = []
  reload()
}

let keywordTimer: ReturnType<typeof setTimeout> | undefined
function onKeywordInput() {
  clearTimeout(keywordTimer)
  keywordTimer = setTimeout(onSearch, 300)
}

function onSearch() {
  // 页内搜索框只按文件名搜，清掉顶栏面板留下的类型/日期条件
  searchType.value = 'filename'
  searchStart.value = ''
  searchEnd.value = ''
  reload(true)
}

function onSelectionChange(rows: AttListItemVo[]) {
  selected.value = rows
}

function downloadOne(row: AttListItemVo) {
  const a = document.createElement('a')
  a.href = cvtR2Url(row.key)
  a.download = row.filename || ''
  document.body.appendChild(a)
  a.click()
  a.remove()
}

function downloadSelected() {
  selected.value.forEach((row, index) => {
    setTimeout(() => downloadOne(row), index * 300)
  })
}

// 点击预览：转交给公共预览组件（附件页与邮件详情页共用）
const previewerRef = ref<InstanceType<typeof attPreviewer> | null>(null)

function previewAttachment(row: AttListItemVo) {
  previewerRef.value?.open(list.value, row, {admin: admin.value})
}

// 面板里取消收藏：收藏 tab 下把该行从列表里去掉
function onPreviewerStarToggled(row: AttListItemVo, next: number) {
  if (tab.value === 'fav' && next === 0) {
    list.value = list.value.filter(item => item.attId !== row.attId)
    total.value -= 1
  }
}

async function toggleStar(row: AttListItemVo) {
  const next = row.isStar ? 0 : 1
  await attStar([row.attId], next)
  row.isStar = next
  if (tab.value === 'fav' && next === 0) {
    list.value = list.value.filter(item => item.attId !== row.attId)
    total.value -= 1
  }
}

async function starSelected() {
  const next = tab.value === 'fav' ? 0 : 1
  const ids = selected.value.map(row => row.attId)
  await attStar(ids, next)
  ElMessage({message: t(next === 1 ? 'favoriteSuccess' : 'unFavoriteSuccess'), type: 'success', plain: true})
  selected.value = []
  fetchList()
}

function deleteSelected() {
  openDeleteDialog(selected.value)
}

function openDeleteDialog(rows: AttListItemVo[]) {
  if (!rows.length) return
  deleteRows.value = rows
  let showNotify = false
  if (admin.value) {
    const v = settingStore.settings.adminDelNotify
    const enabled = v === undefined || v === null || v !== 0
    const other = rows.some(row => row.hasOtherOwner === 1)
    showNotify = enabled && other
  }
  notifyDialog.showNotify = showNotify
  notifyDialog.message = t('deleteAttConfirm')
  notifyDialog.visible = true
}

const deleteRows = ref<AttListItemVo[]>([])

// 管理员删除通知弹窗：仅全部附件页、开关开启、且删到别人的附件时出现
const notifyDialog = reactive({
  visible: false,
  message: '',
  showNotify: false,
})

async function onNotifyDialogConfirm(opts: AttDeleteOptions) {
  const ids = deleteRows.value.map(row => row.attId)
  await attDelete(ids, {...opts, allCopies: admin.value})
  ElMessage({message: t('delSuccessMsg'), type: 'success', plain: true})
  selected.value = []
  deleteRows.value = []
  fetchList()
}

// 右键菜单
const ctxMenu = reactive<{visible: boolean; x: number; y: number; row: AttListItemVo | null}>({visible: false, x: 0, y: 0, row: null})
function showCtxMenu(e: MouseEvent, row: AttListItemVo) {
  e.preventDefault()
  ctxMenu.row = row
  ctxMenu.x = Math.min(e.clientX, window.innerWidth - 170)
  ctxMenu.y = Math.min(e.clientY, window.innerHeight - 190)
  ctxMenu.visible = true
}
function onRowContextMenu(row: AttListItemVo, column: unknown, e: MouseEvent) { showCtxMenu(e, row) }
function onCardContextMenu(e: MouseEvent, row: AttListItemVo) { showCtxMenu(e, row) }
function hideCtxMenu() { ctxMenu.visible = false }
function ctxAction(action: string) {
  const row = ctxMenu.row
  hideCtxMenu()
  if (!row) return
  if (action === 'preview') previewAttachment(row)
  else if (action === 'download') downloadOne(row)
  else if (action === 'star') toggleStar(row)
  else if (action === 'delete') openDeleteDialog([row])
}

async function sendSelected() {
  if (selected.value.length > 10) {
    ElMessage({message: t('sendTooMany'), type: 'warning', plain: true})
    return
  }
  sending.value = true
  try {
    const files: MailForm['attachments'] = []
    for (const row of selected.value) {
      const res = await fetch(cvtR2Url(row.key))
      if (!res.ok) throw new Error(row.filename ?? '')
      const blob = await res.blob()
      const content = await fileToBase64(blob)
      files.push({content, filename: row.filename ?? '', size: row.size ?? 0, contentType: row.mimeType || blob.type})
    }
    uiStore.writerRef?.openWithAttachments(files)
  } catch (e) {
    ElMessage({message: t('fetchAttFailed'), type: 'error', plain: true})
  } finally {
    sending.value = false
  }
}

async function jumpToEmail(row: AttListItemVo) {
  const full = await emailInfo(row.emailId)
  // 只把摘要放进 contentData，正文由详情页 loadDetail 拉（内存缓存，不跨会话存）
  const {content, text, attList, ...summary} = full
  emailStore.contentData.email = summary
  if (full.isSpam) {
    // 垃圾邮件的附件：走垃圾箱语义（与 spam 视图 jumpContent 一致），删除进回收站、顶栏显示「不是垃圾」
    emailStore.contentData.delType = 'spam'
    emailStore.contentData.showUnread = true
    emailStore.contentData.showStar = false
    emailStore.contentData.showReply = false
    emailStore.contentData.showSpam = false
    router.push({name: 'content', params: {mailbox: 'spam'}})
    return
  }
  emailStore.contentData.delType = 'logic'
  emailStore.contentData.showUnread = true
  emailStore.contentData.showStar = true
  emailStore.contentData.showReply = true
  // 只有收到的邮件能标垃圾（与 inbox/sent 视图 jumpContent 一致）
  emailStore.contentData.showSpam = row.emailType !== 1
  router.push({name: 'content', params: {mailbox: row.emailType === 1 ? 'sent' : 'inbox'}})
}
</script>

<style scoped>
.attachments-page {
  padding: 16px 20px;
  height: 100%;
  overflow-y: auto;
  box-sizing: border-box;
  /* 纵向 flex：列表区 flex: 1 撑满剩余高度，加载图标才能居中到内容区正中（跟操作记录页一致） */
  display: flex;
  flex-direction: column;
}

.att-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  position: sticky;
  top: -16px;
  z-index: 21;
  margin: -16px -20px 0;
  padding: 16px 20px 8px;
  background: var(--el-bg-color);
}
.attachments-page:has(.att-header) .att-actions {
  margin-top: 0;
  top: 40px;
}
.attachments-page:has(.att-header) .att-actions::before {
  display: none;
}

.att-tabs {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 16px;
}

.att-tab {
  cursor: pointer;
  color: var(--el-text-color-regular);
}

.att-tab.active {
  color: var(--el-text-color-primary);
  font-weight: 700;
}

.att-title {
  font-size: 16px;
  color: var(--el-text-color-primary);
  font-weight: 700;
}

.tab-divider {
  color: var(--el-border-color);
}

.att-search {
  width: 260px;
}

.att-search-admin {
  margin-left: auto;
}

.scope-wrap {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  margin: -16px -20px 4px;
}

.scope-wrap.fill {
  flex: 1;
  min-height: 0;
  margin-bottom: -16px;
}

.scope-wrap.fill :deep(.admin-scope) {
  flex: 1;
  min-height: 0;
}

.att-content {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  min-width: 0;
}

/* 选中用户：邮箱卡片列在左（260px，同个人区账号列），附件内容在右；卡片列粘住不随表滚动 */
.attachments-page.with-accounts {
  flex-direction: row;
  align-items: flex-start;
}

.attachments-page.with-accounts .scope-wrap {
  width: 260px;
  flex-shrink: 0;
  margin: -16px 0 -16px -20px;
  position: sticky;
  top: -16px;
  height: calc(100vh - 44px);
}

.attachments-page.with-accounts .scope-wrap :deep(.admin-scope) {
  flex: 1;
  min-height: 0;
}

.attachments-page.with-accounts .att-content {
  padding-left: 20px;
}
.attachments-page.with-accounts .att-actions {
  min-height: 43px;
  box-sizing: border-box;
}

@media (max-width: 767px) {
  .attachments-page.with-accounts {
    flex-direction: column;
    align-items: stretch;
  }

.scope-wrap:not(.fill) {
    position: fixed;
    left: 0;
    top: 60px;
    bottom: 0;
    width: 78vw;
    max-width: 320px;
    z-index: 60;
    margin: 0;
    background: var(--el-bg-color);
    box-shadow: 2px 0 16px rgba(0, 0, 0, 0.18);
  }
}

.att-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: -16px -20px 0;
  position: sticky;
  top: -16px;
  z-index: 20;
  padding: 8px 20px;
  background: var(--el-bg-color);
  box-shadow: var(--header-actions-border);
}
.att-actions::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: -16px;
  height: 16px;
  background: var(--el-bg-color);
}

.att-actions .toolbar-btn.disabled {
  opacity: 0.45;
  pointer-events: none;
}
.att-actions .el-input__wrapper { height: 30px; }
.att-actions .el-select__wrapper { min-height: 30px; }

.att-filter {
  width: 130px;
  margin-left: auto;
}

.att-list-wrap {
  position: relative;
  flex: 1;
}

/* 加载遮罩：跟用户/角色/操作记录页同一套（四点图标 + 居中 + 蒙层 + 淡入淡出） */
.loading {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: var(--loadding-background);
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  z-index: 2;
}

.loading-show {
  transition: all 200ms ease 200ms;
  opacity: 1;
}

.loading-hide {
  pointer-events: none;
  transition: var(--loading-hide-transition);
  opacity: 0;
}

.att-table {
  width: 100%;
}

.file-cell {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  min-width: 0;
}

.file-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-name:hover {
  color: var(--el-color-primary);
}

.star-icon {
  cursor: pointer;
  flex-shrink: 0;
}

.subject-cell {
  cursor: pointer;
  color: var(--el-text-color-regular);
}

.subject-cell:hover {
  color: var(--el-color-primary);
}

.cat-tabs {
  display: flex;
  gap: 14px;
  overflow-x: auto;
  scrollbar-width: none;
  border-bottom: 1px solid var(--el-border-color-lighter);
  margin-bottom: 4px;
}

.cat-tabs::-webkit-scrollbar {
  display: none;
}

.cat-tab {
  flex-shrink: 0;
  padding: 6px 2px 10px;
  font-size: 15px;
  color: var(--secondary-text-color);
  cursor: pointer;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
}

.cat-tab.active {
  color: var(--el-text-color-primary);
  font-weight: 600;
  border-bottom-color: var(--el-color-primary);
}

.att-cards {
  min-height: 200px;
}

.att-empty {
  text-align: center;
  color: var(--secondary-text-color);
  padding: 60px 0;
  font-size: 14px;
}

.att-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 2px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  cursor: pointer;
}

.att-card.selected {
  background: var(--el-color-primary-light-9);
}

.card-icon {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  border-radius: 10px;
  background: var(--light-ill);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.card-icon.checked {
  background: var(--el-color-primary);
}

.card-body {
  flex: 1;
  min-width: 0;
}

.card-name {
  font-size: 15px;
  color: var(--el-text-color-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-meta {
  font-size: 13px;
  color: var(--secondary-text-color);
  margin-top: 5px;
}

.card-sub {
  font-size: 13px;
  color: var(--secondary-text-color);
  margin-top: 5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-star {
  flex-shrink: 0;
  cursor: pointer;
}

.att-more {
  text-align: center;
  color: var(--secondary-text-color);
  font-size: 13px;
  padding: 16px 0;
}

@media (max-width: 767px) {
  .attachments-page {
    padding: 12px;
  }

  .scope-wrap {
    margin: -12px -12px 4px;
  }

  .scope-wrap.fill {
    margin-bottom: -12px;
  }

  .att-header {
    flex-wrap: wrap;
    gap: 10px;
  }

  .att-search {
    flex: 1 1 100%;
    width: auto;
  }

  .att-actions {
    flex-wrap: wrap;
  }

  .att-filter {
    margin-left: 0;
  }

  .preview-pdf iframe {
    height: calc(100vh - 150px);
  }

  .preview-text {
    max-height: calc(100vh - 150px);
  }

  .preview-media video {
    max-height: calc(100vh - 170px);
  }

  .preview-office {
    height: calc(100vh - 150px);
  }
}


.att-filter-admin {
  margin-left: 0;
}


.att-account-toggle {
  cursor: pointer;
  color: var(--el-text-color-regular);
  flex-shrink: 0;
}

.att-sort {
  width: 110px;
}

.att-ctx-menu {
  position: fixed;
  z-index: 3000;
  min-width: 150px;
  padding: 6px;
  background: var(--el-bg-color-overlay);
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  box-shadow: var(--el-box-shadow-light);
}
.att-ctx-item {
  padding: 8px 12px;
  border-radius: 6px;
  font-size: 14px;
  cursor: pointer;
  color: var(--el-text-color-primary);
}
.att-ctx-item:hover { background: var(--el-fill-color-light); }
.att-ctx-item.danger { color: var(--el-color-danger); }
</style>
