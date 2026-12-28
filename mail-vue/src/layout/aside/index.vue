<template>
  <el-scrollbar class="scroll">
    <div>
      <div class="title" :class="{ 'title-display': titleUsesDisplayFont }">
        <img class="logo" :src="logoUrl" alt="" />
        <div>{{settingStore.settings.title}}</div>
      </div>
      <button class="compose-bar" type="button" @click="openCompose">
        <Icon icon="hugeicons:quill-write-01" width="22" height="22" />
        <span>{{ $t('compose') }}</span>
      </button>
      <el-menu :collapse="false" style="margin-top: 6px">
        <!-- 个人区：顺序与显隐由 sidebarStore 控制（个人设置「界面与显示」里改）；
             文件夹组放在「个人设置」下面（侧边栏最底部，用户 2026-12-08 要求），分两段渲染 -->
        <el-menu-item v-for="item in personalBeforeFolders" :key="item.key"
                      @click="router.push({name: item.key})" :index="item.key"
                      :class="route.meta.name === item.key ? 'choose-item' : ''">
          <Icon :icon="item.icon" :width="item.size" :height="item.size" :class="item.cls" />
          <span class="menu-name" :style="{ marginLeft: (item.labelMargin || 16) + 'px' }">{{$t(item.label)}}</span>
          <span v-if="unreadBadge(item.key)" class="menu-badge">{{ unreadBadge(item.key) }}</span>
        </el-menu-item>
      </el-menu>
      <el-menu :collapse="false">
        <!-- 个人区后段（我的附件/通讯录/个人设置） -->
        <el-menu-item v-for="item in personalAfterFolders" :key="item.key"
                      @click="router.push({name: item.key})" :index="item.key"
                      :class="route.meta.name === item.key ? 'choose-item' : ''">
          <Icon :icon="item.icon" :width="item.size" :height="item.size" :class="item.cls" />
          <span class="menu-name" :style="{ marginLeft: (item.labelMargin || 16) + 'px' }">{{$t(item.label)}}</span>
          <span v-if="unreadBadge(item.key)" class="menu-badge">{{ unreadBadge(item.key) }}</span>
        </el-menu-item>
      </el-menu>
      <!-- 我的文件夹：当前账号的自定义文件夹（独立于 sidebarStore 的 9 条目自定义系统，
           不进 hidden/order 那套）；放在「个人设置」下面（侧边栏最底部，用户 2026-12-08
           要求）。组头行与菜单项同款（图标/文字 x 与收件箱行一致），▸/▾ 箭头放图标左边
           （QQ 样式）、+ 号放行右；点组头行展开/收起，点文件夹行进视图，… 菜单里改名/删除。
           注意：这块不能放进上面的 el-menu 插槽里——插槽编译为 stable，菜单的 effect
           订阅不到 folderStore.accountId，改值后不重渲染（2026-12-08 实测）；v-if 包在
           外层 div 上，由 aside 自己的 render effect 跟踪。文件夹行仍用 el-menu-item，
           它必须有菜单祖先，所以单独包一个 el-menu。 -->
      <div class="folder-section" v-if="folderStore.accountId">
        <div class="el-menu-item folder-group-row" @click="foldersExpanded = !foldersExpanded">
          <!-- 没有子文件夹（也没在新建）时不显示展开箭头：visibility 隐藏但留住 14px 占位，
               文件夹图标仍落在 x=22 与其他菜单项对齐（2026-12-28 用户截图指出） -->
          <button class="folder-chevron" type="button" @click.stop="foldersExpanded = !foldersExpanded"
                  :style="{ visibility: (folderStore.folders.length || inlineCreate.visible) ? 'visible' : 'hidden' }">
            <Icon :icon="foldersExpanded ? 'fluent:chevron-down-20-regular' : 'fluent:chevron-right-20-regular'" width="14" height="14" />
          </button>
          <Icon icon="fluent:folder-20-regular" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('myFolders')}}</span>
          <span class="folder-group-spacer"></span>
          <button class="folder-add" type="button" :title="$t('newFolder')" @click.stop="openInlineCreate">
            <Icon icon="fluent:add-20-regular" width="16" height="16" />
          </button>
        </div>
        <!-- collapse-transition 必须关：el-menu 默认把它包进 ElMenuCollapseTransition，
             收起时跑 0.3s 的 leave 动画才 display:none（实测收起 320ms、展开 5ms），
             动画钩子还残留 width/overflow:hidden 内联样式，子项边距不再合并、子列表
             高 75→81px、组头与首个子项间距 3→6px（2026-12-08 用户实测指出）。
             关掉后 v-show 直接翻 display，两边都瞬时、间距不变 -->
        <el-menu v-show="foldersExpanded" :collapse="false" :collapse-transition="false">
          <el-menu-item v-for="(f, fIndex) in folderStore.folders" :key="f.folderId"
                        @click="router.push({name: 'folder', params: {id: f.folderId}})" :index="'folder-' + f.folderId"
                        :class="['folder-sub-item', route.name === 'folder' && Number(route.params.id) === f.folderId ? 'choose-item' : '']">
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
                    <el-dropdown-item @click="openRenameDialog(f)">
                      <div class="right-dropdown-item">
                        <Icon icon="fluent:edit-20-regular" width="20" height="20" />
                        <span>{{$t('rename')}}</span>
                      </div>
                    </el-dropdown-item>
                    <el-dropdown-item :disabled="fIndex === 0" @click="moveFolder(f, 'up')">
                      <div class="right-dropdown-item">
                        <Icon icon="fluent:arrow-up-20-regular" width="20" height="20" />
                        <span>{{$t('moveUp')}}</span>
                      </div>
                    </el-dropdown-item>
                    <el-dropdown-item :disabled="fIndex === folderStore.folders.length - 1" @click="moveFolder(f, 'down')">
                      <div class="right-dropdown-item">
                        <Icon icon="fluent:arrow-down-20-regular" width="20" height="20" />
                        <span>{{$t('moveDown')}}</span>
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
        <!-- 内联新建：学 QQ，点 + 后在列表下方出现输入框 + 保存，不再弹新建弹窗；
             输入框与保存/× 合成一个控件：边框画在外层盒子上，保存与 × 都嵌在框内右侧 -->
        <div v-if="foldersExpanded && inlineCreate.visible" class="folder-inline-create">
          <div class="folder-inline-box">
            <input ref="inlineCreateInput" v-model="inlineCreate.name" class="folder-inline-input"
                   :placeholder="$t('folderName')" maxlength="20"
                   @keyup.enter="saveInlineCreate" @keyup.esc="cancelInlineCreate" />
            <button class="folder-inline-save" type="button" @click="saveInlineCreate">{{ $t('save') }}</button>
            <button class="folder-inline-cancel" type="button" :title="$t('cancel')" @click="cancelInlineCreate">
              <Icon icon="fluent:dismiss-20-regular" width="16" height="16" />
            </button>
          </div>
        </div>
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
      <!-- 管理区下钻：全部邮件/全部附件选中某用户后，他的邮箱出现在这里（像个人区文件夹组），
           点邮箱切换页面内容；返回用户列表或离开管理页后整组消失 -->
      <template v-if="adminScopeStore.user">
        <div class="manage-title">
          <div class="admin-scope-user" :title="adminScopeStore.user.email">{{ adminScopeStore.user.email }}</div>
        </div>
        <el-menu :collapse="false" :collapse-transition="false" style="margin-top: 6px">
          <el-menu-item v-for="a in adminScopeStore.accounts" :key="a.accountId"
                        @click="chooseAdminAccount(a)" :index="'admin-account-' + a.accountId"
                        :class="['folder-sub-item', a.accountId === adminScopeStore.accountId ? 'choose-item' : '']">
            <Icon icon="fluent:mail-20-regular" width="20" height="20" />
            <span class="menu-name" style="margin-left: 16px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" :title="a.email">{{ a.email }}</span>
            <!-- 邮件模式只留未读徽标（同个人区文件夹），给邮箱地址腾宽度；附件模式显示附件数 -->
            <span v-if="adminScopeStore.countType === 'attachment'" class="admin-scope-count">{{ a.attCount }}</span>
            <span v-if="adminScopeStore.countType === 'email' && a.unreadCount > 0" class="menu-badge">{{ a.unreadCount > 99 ? '99+' : a.unreadCount }}</span>
          </el-menu-item>
        </el-menu>
      </template>
      <!-- 重命名文件夹弹窗（新建已改成内联输入，不再走弹窗；空名与重名由后端拦，拦截器会弹后端文案）。
           append-to-body 必须加：Element Plus 2.13.1 的 el-dialog 默认不传送到 body
           （appendToBody 是无默认值的 Boolean，缺省 false），对话框会原地渲染在侧边栏 aside
           的滚动容器里；手机抽屉只有 220px 宽且裁切内容，335px 的弹窗右半边被裁掉、确定按钮
           看不见（2026-12-08 用户截图 + 无头复现实测：抽屉打开态对话框被裁在抽屉宽处，只剩
           取消可见；抽屉收起态整个对话框在屏幕外，两个按钮都看不见）。 -->
      <!-- 新建文件夹弹窗：右键/移动菜单里的「新建文件夹」打开（上游 ee25962），
           建好后把带来的邮件直接移进去；侧边栏 + 号仍走内联新建 -->
      <el-dialog v-model="uiStore.folderEditor.open" :title="$t('newFolder')" width="335" append-to-body>
        <el-input v-model="uiStore.folderEditor.name" :placeholder="$t('folderNamePlaceholder')" :maxlength="20" show-word-limit @keyup.enter="saveFolderEditor" />
        <template #footer>
          <el-button @click="uiStore.folderEditor.open = false">{{ $t('cancel') }}</el-button>
          <el-button type="primary" :loading="folderEditorBusy" @click="saveFolderEditor">{{ $t('confirm') }}</el-button>
        </template>
      </el-dialog>
      <el-dialog v-model="folderDialog.visible" :title="$t('renameFolder')" width="335" append-to-body>
        <el-input v-model="folderDialog.name" :placeholder="$t('folderNamePlaceholder')" :maxlength="20" show-word-limit @keyup.enter="saveRenameDialog" />
        <template #footer>
          <el-button @click="folderDialog.visible = false">{{ $t('cancel') }}</el-button>
          <el-button type="primary" @click="saveRenameDialog">{{ $t('confirm') }}</el-button>
        </template>
      </el-dialog>
    </div>
  </el-scrollbar>
</template>

<script setup>
import router from "@/router/index.js";
import {computed, onMounted, watch, reactive, ref, nextTick} from "vue";
import { useRoute } from "vue-router";
import {Icon} from "@iconify/vue";
import {ElMessage, ElMessageBox} from "element-plus";
import {useI18n} from "vue-i18n";
import {useSettingStore} from "@/store/setting.js";
import {useUiStore} from "@/store/ui.js";
import {useSidebarStore} from "@/store/sidebar.js";
import {useAccountStore} from "@/store/account.js";
import {useFolderStore} from "@/store/folder.js";
import {useAdminScopeStore} from "@/store/admin-scope.js";
import {useEmailStore} from "@/store/email.js";
import {folderAdd, folderRename, folderDelete, folderSort, folderMove} from "@/request/folder.js";
import {hasPerm} from "@/perm/perm.js";

const settingStore = useSettingStore();
const uiStore = useUiStore();
const sidebarStore = useSidebarStore();
const accountStore = useAccountStore();
const folderStore = useFolderStore();
const adminScopeStore = useAdminScopeStore();

// 管理区下钻在侧栏切换邮箱：页面内容跟着换，手机抽屉顺手关上
function chooseAdminAccount(a) {
  adminScopeStore.setAccountId(a.accountId)
  if (window.innerWidth <= 1024) uiStore.asideShow = false
}
const emailStore = useEmailStore();
const {t} = useI18n();
const route = useRoute();

// 个人区条目（图标尺寸与边距照抄原来的写法，外观不变；顺序与显隐由 sidebarStore 控制）
const personalItems = [
  { key: 'email', icon: 'fluent:mail-inbox-20-regular', size: 20, label: 'inbox', perm: null },
  { key: 'send', icon: 'fluent:send-20-regular', size: 20, label: 'sent', perm: null },
  { key: 'draft', icon: 'fluent:document-20-regular', size: 20, label: 'drafts', perm: null },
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

// 个人菜单分两段渲染（前六项一组、其余一组）；文件夹组不插在中间，放在「个人设置」
// 下面（侧边栏最底部，用户 2026-12-08 要求）。用户在个人设置里调的顺序在组内保持
//（按 sidebarStore.visibleKeys 的顺序过滤）
const FOLDER_GROUP_BEFORE = ['email', 'send', 'draft', 'star', 'spam', 'trash']
const personalBeforeFolders = computed(() => visiblePersonalItems.value.filter(item => FOLDER_GROUP_BEFORE.includes(item.key)))
const personalAfterFolders = computed(() => visiblePersonalItems.value.filter(item => !FOLDER_GROUP_BEFORE.includes(item.key)))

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

// 文件夹组展开/收起（QQ 式 ▸/▾，默认折叠；点过后持久化记住，刷新按上次的来）
const foldersExpanded = computed({
  get: () => uiStore.foldersExpanded ?? false,
  set: (v) => { uiStore.foldersExpanded = v },
})

// 内联新建文件夹（学 QQ）：点 + 后在列表下方出输入框 + 保存；回车保存、Esc/× 取消
const inlineCreate = reactive({ visible: false, name: '' })
const inlineCreateInput = ref(null)
function openInlineCreate() {
  if (!foldersExpanded.value) foldersExpanded.value = true
  inlineCreate.visible = true
  inlineCreate.name = ''
  nextTick(() => inlineCreateInput.value?.focus())
}
function cancelInlineCreate() {
  inlineCreate.visible = false
  inlineCreate.name = ''
}
function saveInlineCreate() {
  const name = inlineCreate.name.trim()
  if (!name) {
    ElMessage({ message: t('folderNamePlaceholder'), type: 'warning', plain: true })
    return
  }
  // 乐观新建：立刻在侧边栏出现新行并跳进视图，接口在后台跑（链路 1–5 秒，
  // 原来要等新建 + 刷新两轮请求回来才有动静，用户手机上卡几秒）。
  // 临时 id 是负数，进视图后邮件列表为空（后端按 folder_id 过滤，不存在的 id
  // 就是空列表，不报错）；接口回来后用真实 id 替换，路由也换成真实 id。
  // 失败（重名等）时撤回临时行并跳回收件箱，拦截器已弹后端文案，这里不再重复弹错
  const temp = folderStore.addOptimistic(name)
  inlineCreate.visible = false
  inlineCreate.name = ''
  if (!foldersExpanded.value) foldersExpanded.value = true
  // 注意：folder 视图是懒加载（也不在启动预取清单里），push 的导航要等 chunk
  // 到才落定；接口先回来时 route 还是旧路由，直接拿 route 判断会跳过结算，
  // 之后 chunk 一到导航落定就停在临时 id 的空视图上。所以把导航 promise 存
  // 下来，结算时等它落定后再判断是否还停在临时文件夹上；用户中途自己切走
  // 了（导航被中断）就不再动他的路由。
  const nav = router.push({ name: 'folder', params: { id: temp.folderId } })
  const afterNav = (fn) => {
    const run = () => {
      if (route.name === 'folder' && Number(route.params.id) === temp.folderId) fn()
    }
    nav.then(run, run)
  }
  folderAdd(accountStore.currentAccountId, name).then((data) => {
    if (data?.folderId) {
      folderStore.replaceTemp(temp.folderId, data)
      afterNav(() => router.replace({ name: 'folder', params: { id: data.folderId } }))
      ElMessage({ message: t('folderCreatedMsg'), type: 'success', plain: true })
    } else {
      folderStore.removeTemp(temp.folderId)
      afterNav(() => router.replace({ name: 'email' }))
    }
  }).catch(() => {
    folderStore.removeTemp(temp.folderId)
    afterNav(() => router.replace({ name: 'email' }))
  })
}

// 重命名文件夹弹窗
const folderDialog = reactive({
  visible: false,
  editing: null,
  name: '',
})
function openRenameDialog(folder) {
  // 正在创建中的临时行没有真实 id，改名没有意义，等接口回来再说
  if (folder._pending) {
    ElMessage({ message: t('folderPendingMsg'), type: 'warning', plain: true })
    return
  }
  folderDialog.editing = folder
  folderDialog.name = folder ? folder.name : ''
  folderDialog.visible = true
}
// 右键/移动菜单新建文件夹：建好后把带来的邮件移进去，再发归属信号让各列表拼行
const folderEditorBusy = ref(false)
async function saveFolderEditor() {
  const editor = uiStore.folderEditor
  const name = editor.name.trim()
  if (!name) {
    ElMessage({ message: t('folderNamePlaceholder'), type: 'warning', plain: true })
    return
  }
  if (folderEditorBusy.value) return
  folderEditorBusy.value = true
  try {
    const data = await folderAdd(editor.accountId, name)
    if (data?.folderId && editor.emailIds.length) {
      await folderMove(editor.emailIds, data.folderId, editor.accountId)
      emailStore.pushDeleteIds(editor.emailIds)
      ElMessage({ message: t('moveSuccessMsg'), type: 'success', plain: true })
    } else {
      ElMessage({ message: t('folderCreatedMsg'), type: 'success', plain: true })
    }
    editor.open = false
    if (!foldersExpanded.value) foldersExpanded.value = true
    folderStore.refresh()
    sidebarStore.refreshUnread()
    editor.onDone?.()
  } catch {
    // 重名等错误拦截器已弹后端文案，弹窗留着让用户改名
  } finally {
    folderEditorBusy.value = false
  }
}

function saveRenameDialog() {
  const editing = folderDialog.editing
  const name = folderDialog.name.trim()
  folderRename(editing.folderId, name).then(async () => {
    folderDialog.visible = false
    ElMessage({ message: t('folderRenamedMsg'), type: 'success', plain: true })
    await folderStore.refresh()
  })
}

// 删除文件夹：里面的邮件先由后端移回收件箱；正在看这个文件夹时跳回收件箱视图
// 上移/下移文件夹（上游 3669d91 的排序）：服务端交换后重拉列表
async function moveFolder(folder, direction) {
  if (folder._pending) return
  await folderSort(folder.folderId, direction)
  folderStore.refresh()
}

function confirmDeleteFolder(folder) {
  // 正在创建中的临时行没有真实 id，删它没有意义，等接口回来再说
  if (folder._pending) {
    ElMessage({ message: t('folderPendingMsg'), type: 'warning', plain: true })
    return
  }
  ElMessageBox.confirm(t('deleteFolderConfirm'), {
    confirmButtonText: t('confirm'),
    cancelButtonText: t('cancel'),
    type: 'warning'
  }).then(() => {
    // 乐观删除：点确定立刻从侧边栏消失；正在看它就立刻回收件箱，接口在后台跑
    // （原来要等删除 + 刷新两轮请求回来才有动静，用户手机上卡几秒）。
    // 失败时把行插回原位置（拦截器已弹后端文案，这里不再重复弹错）
    const removed = folderStore.removeOptimistic(folder.folderId)
    const wasViewing = route.name === 'folder' && Number(route.params.id) === folder.folderId
    if (wasViewing) {
      router.push({ name: 'email' })
    }
    folderDelete(folder.folderId).then((res) => {
      ElMessage({ message: t('folderDeletedMsg'), type: 'success', plain: true })
      // 归属信号：回来的邮件不在收件箱列表里（needsRefresh），在文件夹/全部邮件
      // 列表里则当场拼掉行；没这句 keep-alive 的收件箱切回来还是旧数据
      if (res?.emailIds?.length) emailStore.pushDeleteIds(res.emailIds)
      if (res?.emailIds?.length && route.name === 'email') {
        // 正看着收件箱且确有邮件回流：回来的邮件要立刻出现，不能等手动刷新；
        // 空文件夹删除没有邮件回来，不整列重拉
        emailStore.emailScroll?.refreshList()
      }
      // 后台同步一份列表，再把 hiddenIds 里的 id 清掉（refresh 进行中时复用同一请求，
      // 结算时 hiddenIds 还在，刚删的行不会闪回来）
      Promise.resolve(folderStore.refresh()).finally(() => folderStore.confirmRemoved(folder.folderId))
    }).catch(() => {
      if (removed) folderStore.restoreAt(removed.folder, removed.index)
      if (wasViewing) {
        router.push({ name: 'folder', params: { id: folder.folderId } })
      }
    })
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

.admin-scope-user {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding-right: 12px;
}

.admin-scope-count {
  font-size: 12px;
  color: var(--secondary-text-color);
  margin-left: 8px;
}

.folder-section {
  margin-top: 0;
}

/* 组头行：复用 el-menu-item 的盒模型（与收件箱行同款边距/行高/悬停），点行展开/收起；
   注意：这行是裸 div（不在 el-menu 里），--el-menu-text-color 变量够不着它，
   Element Plus 的 .el-menu-item 颜色声明会失效、回退成 body 字色（深色主题下发灰看不清，
   2026-12-08 用户截图指出），所以字色与图标色直接写 --aside-text-color，跟菜单项一致；
   箭头放图标左边（QQ 样式）：行左内边距清掉、左外边距收 4px，14px 箭头贴边放，
   文件夹图标仍落在 x=22、文字 x=58，与收件箱行对齐 */
.folder-group-row {
  cursor: pointer;
  color: var(--aside-text-color);
}

.el-menu-item.folder-group-row {
  margin: 2px 12px 2px 8px !important;
  padding: 0 10px 0 0 !important;
}

.folder-group-row .folder-chevron {
  width: 14px;
}

.folder-group-spacer {
  flex: 1;
}

/* 子文件夹行：比组头行多缩进一级（图标对齐组头行的文字） */
.el-menu-item.folder-sub-item {
  padding-left: 34px !important;
}

/* 内联新建行：与子文件夹行同边距；左边留 34px，让输入框左缘与子行图标左缘对齐、
   右缘与子行右缘对齐（2026-12-08 用户截图指出输入框边缘没对齐） */
.folder-inline-create {
  display: flex;
  align-items: center;
  height: 32px;
  margin: 2px 12px;
  padding: 0 0 0 34px;
  border-radius: 6px;
}

/* 输入框与保存/× 合成一个控件：边框画在外层盒子上，保存与 × 都嵌在框内右侧；
   盒子 flex:1 + min-width:0，收进现有侧边栏宽度、不撑宽 */
.folder-inline-box {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  box-sizing: border-box;
  height: 28px;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  background: var(--el-bg-color);
  overflow: hidden;
}

.folder-inline-box:focus-within {
  border-color: var(--el-color-primary);
}

.folder-inline-input {
  /* flex-basis 用 0px 定长而不用 0%：侧边栏是不定宽容器（el-aside 按内容定宽），
     百分比 basis 会退化成内容宽（input 默认 size=20 约 190px），整行最大内容宽
     287px、把侧边栏从 260px 撑到 311px（2026-12-08 用户实测指出新建时侧边栏被拉宽） */
  flex: 1 1 0;
  width: 0;
  min-width: 0;
  height: 100%;
  padding: 0 8px;
  border: 0;
  background: transparent;
  color: var(--el-text-color-primary);
  font-size: 14px;
  outline: none;
}

.folder-inline-save {
  flex-shrink: 0;
  align-self: stretch;
  display: inline-flex;
  align-items: center;
  border: 0;
  background: transparent;
  color: var(--el-color-primary);
  font-size: 14px;
  cursor: pointer;
  padding: 0 6px;
}

.folder-inline-cancel {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin-right: 3px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--aside-text-color);
  cursor: pointer;
}

@media (hover: hover) {
  .folder-inline-cancel:hover {
    background: var(--aside-hover-bg);
  }
}

/* + 号：桌面 hover 才显示（QQ 习惯），触屏常显 */
@media (hover: hover) {
  .folder-group-row .folder-add {
    opacity: 0;
  }

  .folder-group-row:hover .folder-add,
  .folder-group-row:focus-within .folder-add {
    opacity: 1;
  }
}

.folder-chevron,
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
  .folder-chevron:hover,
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
  margin: 2px 12px !important;
  border-radius: 6px;
  height: 32px;
  padding: 0 10px !important;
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
  height: 20px;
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
  width: 220px; /* 侧边栏宽 260→220px（2026-12-08 用户要求再缩减一点） */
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
