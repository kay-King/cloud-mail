<template>
  <el-scrollbar class="scroll">
    <div>
      <div class="title" :class="{ 'title-display': titleUsesDisplayFont }">
        <img class="logo" :src="logoUrl" alt="" />
        <div>{{settingStore.settings.title}}</div>
      </div>
      <button v-perm="'email:send'" class="compose-bar" type="button" @click="openCompose">
        <Icon icon="hugeicons:quill-write-01" width="22" height="22" />
        <span>{{ $t('compose') }}</span>
      </button>
      <el-menu :collapse="false" style="margin-top: 6px">
        <!-- 个人区：顺序与显隐由 sidebarStore 控制（个人设置「界面与显示」里改） -->
        <el-menu-item v-for="item in visiblePersonalItems" :key="item.key"
                      @click="router.push({name: item.key})" :index="item.key"
                      :class="route.meta.name === item.key ? 'choose-item' : ''">
          <Icon :icon="item.icon" :width="item.size" :height="item.size" :class="item.cls" />
          <span class="menu-name" :style="{ marginLeft: (item.labelMargin || 16) + 'px' }">{{$t(item.label)}}</span>
          <span v-if="unreadBadge(item.key)" class="menu-badge">{{ unreadBadge(item.key) }}</span>
        </el-menu-item>
      </el-menu>
      <!-- 我的文件夹：当前账号的自定义文件夹（独立于 sidebarStore 的 9 条目自定义系统，
           不进 hidden/order 那套）；点行进文件夹视图，… 菜单里改名/删除。
           注意：这块不能放进上面的 el-menu 插槽里——插槽编译为 stable，菜单的 effect
           订阅不到 folderStore.accountId，改值后不重渲染（2026-12-08 实测）；v-if 包在
           外层 div 上，由 aside 自己的 render effect 跟踪。文件夹行仍用 el-menu-item，
           它必须有菜单祖先，所以单独包一个 el-menu。 -->
      <div class="folder-section" v-if="folderStore.accountId">
        <div class="folder-title">
          <span>{{$t('myFolders')}}</span>
          <button class="folder-add" type="button" :title="$t('newFolder')" @click="openFolderDialog(null)">
            <Icon icon="fluent:add-20-regular" width="16" height="16" />
          </button>
        </div>
        <el-menu :collapse="false">
          <el-menu-item v-for="f in folderStore.folders" :key="f.folderId"
                        @click="router.push({name: 'folder', params: {id: f.folderId}})" :index="'folder-' + f.folderId"
                        :class="route.name === 'folder' && Number(route.params.id) === f.folderId ? 'choose-item' : ''">
            <Icon icon="fluent:folder-20-regular" width="20" height="20" />
            <span class="menu-name" style="margin-left: 16px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">{{ f.name }}</span>
            <span v-if="f.unread > 0" class="menu-badge">{{ f.unread > 99 ? '99+' : f.unread }}</span>
            <span class="folder-more-wrap" @click.stop>
              <el-dropdown trigger="click" placement="bottom-start">
                <button class="folder-more" type="button" @click.stop>
                  <Icon icon="fluent:more-horizontal-20-regular" width="16" height="16" />
                </button>
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item @click="openFolderDialog(f)">
                      <div class="right-dropdown-item">
                        <Icon icon="fluent:edit-20-regular" width="20" height="20" />
                        <span>{{$t('rename')}}</span>
                      </div>
                    </el-dropdown-item>
                    <el-dropdown-item @click="confirmDeleteFolder(f)">
                      <div class="right-dropdown-item">
                        <Icon class="icon-huge" icon="hugeicons:delete-02" width="20" height="20" />
                        <span>{{$t('delete')}}</span>
                      </div>
                    </el-dropdown-item>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
            </span>
          </el-menu-item>
        </el-menu>
      </div>
      <div class="manage-title" v-perm="['all-email:query','user:query','role:query','setting:query','analysis:query','reg-key:query','audit:query']">
        <div>{{$t('manage')}}</div>
      </div>
      <el-menu :collapse="false" style="margin-top: 6px">
        <el-menu-item @click="router.push({name: 'analysis'})" index="analysis" v-perm="'analysis:query'"
                      :class="route.meta.name === 'analysis' ? 'choose-item' : ''">
          <Icon icon="fluent:data-pie-20-regular" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('analytics')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'user'})" index="setting" v-perm="'user:query'"
                      :class="route.meta.name === 'user' ? 'choose-item' : ''">
          <Icon icon="fluent:person-20-regular" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('allUsers')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'all-email'})" index="all-email" v-perm="'all-email:query'"
                      :class="route.meta.name === 'all-email' ? 'choose-item' : ''">
          <Icon icon="fluent:mail-list-20-regular" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('allMail')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'all-attachments'})" index="all-attachments" v-perm="'all-email:query'"
                      :class="route.meta.name === 'all-attachments' ? 'choose-item' : ''">
          <Icon icon="fluent:attach-20-regular" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('allAttachments')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'audit'})" index="audit" v-perm="'audit:query'"
                      :class="route.meta.name === 'audit' ? 'choose-item' : ''">
          <Icon icon="fluent:history-20-regular" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('auditLog')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'role'})" index="setting" v-perm="'role:query'"
                      :class="route.meta.name === 'role' ? 'choose-item' : ''">
          <Icon icon="fluent:lock-closed-20-regular" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('permissions')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'reg-key'})" index="reg-key" v-perm="'reg-key:query'"
                      :class="route.meta.name === 'reg-key' ? 'choose-item' : ''">
          <Icon icon="fluent:fingerprint-20-regular" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('inviteCode')}}</span>
        </el-menu-item>
        <el-menu-item @click="router.push({name: 'sys-setting'})" index="sys-setting" v-perm="'setting:query'"
                      :class="route.meta.name === 'sys-setting' ? 'choose-item' : ''">
          <Icon icon="fluent:server-20-regular" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('SystemSettings')}}</span>
        </el-menu-item>
      </el-menu>
      <!-- 新建/重命名文件夹弹窗（空名与重名由后端拦，拦截器会弹后端文案） -->
      <el-dialog v-model="folderDialog.visible" :title="folderDialog.editing ? $t('renameFolder') : $t('newFolder')" width="335">
        <el-input v-model="folderDialog.name" :placeholder="$t('folderNamePlaceholder')" :maxlength="20" show-word-limit @keyup.enter="saveFolderDialog" />
        <template #footer>
          <el-button @click="folderDialog.visible = false">{{ $t('cancel') }}</el-button>
          <el-button type="primary" @click="saveFolderDialog">{{ $t('confirm') }}</el-button>
        </template>
      </el-dialog>
    </div>
  </el-scrollbar>
</template>

<script setup>
import router from "@/router/index.js";
import {computed, onMounted, watch, reactive} from "vue";
import { useRoute } from "vue-router";
import {Icon} from "@iconify/vue";
import {ElMessage, ElMessageBox} from "element-plus";
import {useI18n} from "vue-i18n";
import {useSettingStore} from "@/store/setting.js";
import {useUiStore} from "@/store/ui.js";
import {useSidebarStore} from "@/store/sidebar.js";
import {useAccountStore} from "@/store/account.js";
import {useFolderStore} from "@/store/folder.js";
import {useEmailStore} from "@/store/email.js";
import {folderAdd, folderRename, folderDelete} from "@/request/folder.js";
import {hasPerm} from "@/perm/perm.js";

const settingStore = useSettingStore();
const uiStore = useUiStore();
const sidebarStore = useSidebarStore();
const accountStore = useAccountStore();
const folderStore = useFolderStore();
const emailStore = useEmailStore();
const {t} = useI18n();
const route = useRoute();

// 个人区条目（图标尺寸与边距照抄原来的写法，外观不变；顺序与显隐由 sidebarStore 控制）
const personalItems = [
  { key: 'email', icon: 'fluent:mail-inbox-20-regular', size: 20, label: 'inbox', perm: null },
  { key: 'send', icon: 'fluent:send-20-regular', size: 20, label: 'sent', perm: 'email:send' },
  { key: 'draft', icon: 'fluent:document-20-regular', size: 20, label: 'drafts', perm: 'email:send' },
  { key: 'star', icon: 'fluent:star-20-regular', size: 20, label: 'starred', perm: null },
  { key: 'spam', icon: 'fluent:folder-prohibited-20-regular', size: 20, label: 'spam', perm: null },
  { key: 'trash', icon: 'hugeicons:delete-02', size: 20, label: 'trash', perm: null, cls: 'icon-huge' },
  { key: 'attachments', icon: 'fluent:attach-20-regular', size: 20, label: 'myAttachments', perm: null },
  { key: 'contacts', icon: 'fluent:people-20-regular', size: 20, label: 'contacts', perm: null },
  { key: 'setting', icon: 'fluent:settings-20-regular', size: 20, label: 'settings', perm: null },
]
// 权限过滤走 hasPerm（计算属性，权限晚到也能补上；原来的 v-perm 指令在 mounted 时删元素，权限晚到就回不来了）
const visiblePersonalItems = computed(() => {
  const byKey = Object.fromEntries(personalItems.map(item => [item.key, item]))
  return sidebarStore.visibleKeys
    .map(key => byKey[key])
    .filter(item => item && (!item.perm || hasPerm(item.perm)))
})

// 未读数字角标：收件箱/星标/垃圾邮件在行尾显示未读数，超过 99 显示 99+，没有未读不显示
const UNREAD_BADGE_KEYS = ['email', 'star', 'spam']
function unreadBadge(key) {
  if (!UNREAD_BADGE_KEYS.includes(key)) {
    return ''
  }
  const count = sidebarStore.unread[key === 'email' ? 'inbox' : key] || 0
  if (count <= 0) {
    return ''
  }
  return count > 99 ? '99+' : String(count)
}

onMounted(() => {
  sidebarStore.load()
  folderStore.load(accountStore.currentAccountId)
})

// 切账号时按新账号重拉文件夹（侧边栏只显示当前账号的文件夹）
watch(() => accountStore.currentAccountId, (id) => {
  folderStore.load(id)
})

// 每次切页面都刷新一次未读数：「有未读时显示」的条目靠它决定显隐，
// 标已读、星标/垃圾切换这些操作做完切页面时，未读数跟着更新
watch(() => route.fullPath, () => {
  sidebarStore.refreshUnread()
  folderStore.refresh()
})
const logoUrl = computed(() => {
  // Logo 跟随品牌主题：默认用 mail.png，各品牌用对应的 SVG 信封
  const brand = uiStore.brand
  const file = brand === 'default' ? 'mail.png' : `mail-${brand}.svg`
  return `${import.meta.env.BASE_URL}${file}`
})
const titleUsesDisplayFont = computed(() => !/\p{Script=Han}/u.test(settingStore.settings.title || ''))

function openCompose() {
  uiStore.writerRef.open()
}

// 新建/重命名文件夹弹窗
const folderDialog = reactive({
  visible: false,
  editing: null,
  name: '',
})
function openFolderDialog(folder) {
  folderDialog.editing = folder
  folderDialog.name = folder ? folder.name : ''
  folderDialog.visible = true
}
function saveFolderDialog() {
  const editing = folderDialog.editing
  const name = folderDialog.name.trim()
  const req = editing
    ? folderRename(editing.folderId, name)
    : folderAdd(accountStore.currentAccountId, name)
  req.then(async (data) => {
    folderDialog.visible = false
    ElMessage({ message: t(editing ? 'folderRenamedMsg' : 'folderCreatedMsg'), type: 'success', plain: true })
    await folderStore.refresh()
    // 新建后直接进该文件夹视图
    if (!editing && data?.folderId) {
      router.push({ name: 'folder', params: { id: data.folderId } })
    }
  })
}

// 删除文件夹：里面的邮件先由后端移回收件箱；正在看这个文件夹时跳回收件箱视图
function confirmDeleteFolder(folder) {
  ElMessageBox.confirm(t('deleteFolderConfirm'), {
    confirmButtonText: t('confirm'),
    cancelButtonText: t('cancel'),
    type: 'warning'
  }).then(async () => {
    const res = await folderDelete(folder.folderId)
    ElMessage({ message: t('folderDeletedMsg'), type: 'success', plain: true })
    // 归属信号：回来的邮件不在收件箱列表里（needsRefresh），在文件夹/全部邮件
    // 列表里则当场拼掉行；没这句 keep-alive 的收件箱切回来还是旧数据
    if (res?.emailIds?.length) emailStore.pushDeleteIds(res.emailIds)
    await folderStore.refresh()
    if (route.name === 'folder' && Number(route.params.id) === folder.folderId) {
      // 回收件箱视图：路由切换后收件箱重新挂载拉取，邮件已经回来
      router.push({ name: 'email' })
    } else if (route.name === 'email') {
      // 正看着收件箱：删文件夹回来的邮件要立刻出现，不能等手动刷新
      emailStore.emailScroll?.refreshList()
    }
  })
}

</script>

<style lang="scss" scoped>

@font-face {
  font-family: "BAHAMASB";
  src: url("/fonts/BAHAMASB.woff") format("woff");
  font-weight: normal;
  font-style: normal;
  font-display: swap;
}

.title {
  margin: 10px 6px;
  height: 45px;
  border-radius: 6px;
  display: flex;
  position: relative;
  font-size: 18px;
  font-weight: 600;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
  color: var(--aside-text-color);
  transition: all 0.3s ease;
  max-width: 240px;
  padding: 0 10px;
  > div {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    max-width: calc(240px - 20px - 32px - 5px);
  }

  .logo {
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    object-fit: contain;
  }

  .user-right-icon {
    align-self: center;
    position: absolute;
    font-size: 12px;
    right: 8px;
    color: var(--aside-text-color);
  }

}

.title.title-display {
  font-family: "BAHAMASB", Inter, "Helvetica Neue", Helvetica, sans-serif;
  font-size: 22px;
  font-weight: normal;
}

.compose-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: calc(100% - 24px);
  height: 42px;
  margin-right: 12px;
  margin-left: 12px;
  margin-bottom: 15px;
  border: 0;
  border-radius: 8px;
  background: var(--el-color-primary);
  color: #ffffff;
  font-family: inherit;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;

  &:hover {
    background: var(--el-color-primary-dark-2);
  }

  @media (max-width: 767px) {
    display: none;
  }
}

.manage-title {
  margin-top: 12px;
  padding-left: 20px;
  color: var(--aside-text-color);
}

.folder-section {
  margin-top: 12px;
}

.folder-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 28px;
  padding-left: 20px;
  padding-right: 12px;
  color: var(--aside-text-color);
}

.folder-add,
.folder-more {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--aside-text-color);
  cursor: pointer;
}

@media (hover: hover) {
  .folder-add:hover,
  .folder-more:hover {
    background: var(--aside-hover-bg);
  }
}

.folder-more-wrap {
  display: inline-flex;
  margin-left: 4px;
  flex-shrink: 0;
}

.el-menu-item {
  margin: 3px 12px !important;
  border-radius: 6px;
  height: 36px;
  padding: 10px !important;
}

.choose-item {
  font-weight: 400;
  background: var(--aside-menu-active-background) !important;
  /* 当前选中菜单的文字与图标跟随品牌主色（默认主题保持白色） */
  color: var(--aside-active-color) !important;
  backdrop-filter: blur(4px);
}

/* 未读数字角标：行尾小圆角牌，浅灰底灰字；选中与未选中一个样，选中态由菜单行自己的底色块表达，不跟角标变色 */
.menu-badge {
  margin-left: auto;
  min-width: 24px;
  height: 22px;
  padding: 0 6px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
  color: var(--el-text-color-regular);
  font-size: 12px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

@media (hover: hover) {
  .el-menu-item:hover {
    background: var(--aside-hover-bg) !important;
  }
}

.menu-name {
  user-select: none;
}


:deep(.el-scrollbar__wrap--hidden-default ) {
  background: var(--aside-backgound) !important;
}

:deep(.el-menu-item) {
  background: var(--aside-backgound);
}

:deep(.el-menu) {
  background: var(--aside-backgound);
}

.el-menu {
  border-right: 0;
  width: 260px;
  /* 菜单文字/悬停跟随品牌主题（原 text-color/active-text-color 属性已改由变量控制） */
  --el-menu-text-color: var(--aside-text-color);
  --el-menu-active-color: var(--aside-text-color);
  --el-menu-bg-color: transparent;
  --el-menu-hover-bg-color: var(--aside-hover-bg);
}

:deep(.el-divider__text) {
  background: var(--aside-backgound);
  color: var(--aside-text-color);
}

.scroll {

}
</style>
