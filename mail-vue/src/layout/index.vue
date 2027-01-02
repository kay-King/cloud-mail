<template>
  <el-container class="layout">
    <el-aside
        class="aside"
        :class="uiStore.asideShow ? 'aside-show' : 'el-aside-hide'">
      <Aside />
    </el-aside>
    <div
        :class="(uiStore.asideShow && isMobile)? 'overlay-show':'overlay-hide'"
        @click="uiStore.asideShow = false"
    ></div>
    <el-container class="main-container">
      <el-main>
        <el-header>
            <Header />
        </el-header>
        <Main />
      </el-main>
    </el-container>
  </el-container>
  <writer ref="writerRef" />
</template>

<script setup lang="ts">
import Aside from '@/layout/aside/index.vue'
import Header from '@/layout/header/index.vue'
import Main from '@/layout/main/index.vue'
import { ref, onMounted, onBeforeUnmount } from 'vue'
import {useUiStore} from "@/store/ui";
import {useUserStore} from "@/store/user";
import i18n from "@/i18n/index";
import writer from '@/layout/write/index.vue'

const uiStore = useUiStore();
const userStore = useUserStore();
const writerRef = ref<InstanceType<typeof writer> | null>(null)
const isMobile = ref(window.innerWidth < 1025)
// 侧边栏只在跨过 1024 断点时才动：进窄屏抽屉模式先收起别盖屏，回宽屏恢复手动状态
//（没手动过按宽度默认展开）；同一模式内拉宽拉窄不碰手动收起/展开
let asideWide = window.innerWidth > 1024
const handleResize = () => {
  isMobile.value = window.innerWidth < 1025
  const wide = window.innerWidth > 1024
  if (wide !== asideWide) {
    asideWide = wide
    uiStore.asideShow = wide ? (uiStore.asideManual ?? true) : false
  }
}

onMounted(() => {
  uiStore.writerRef = writerRef.value

  // 侧边栏初始状态：窄屏收起、宽屏按手动状态（持久化已恢复）
  uiStore.initAside()
  window.addEventListener('resize', handleResize)
  handleResize()

  // 启动时用户信息没加载到：菜单已按无权限降级，提示用户刷新恢复
  if (userStore.loadFailed) {
    ElMessage.warning(i18n.global.t('userInfoLoadFailed'))
  }

  // 空闲时预取分析页与附件页 chunk，点菜单时不用现下载（慢网下最能感觉到）
  const prefetchRoutes = () => {
    import('@/views/analysis/index.vue').catch(() => {})
    import('@/views/attachments/index.vue').catch(() => {})
  }
  if ('requestIdleCallback' in window) {
    requestIdleCallback(prefetchRoutes, {timeout: 8000})
  } else {
    setTimeout(prefetchRoutes, 5000)
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize)
  uiStore.writerRef = null
})
</script>

<style lang="scss" scoped>
.el-aside-hide {
  position: fixed;
  left: 0;
  height: 100%;
  z-index: 100;
  transform: translateX(-100%);
  transition: all 100ms ease;
}

.aside-show {
  -webkit-box-shadow: var(--aside-right-border);
  box-shadow: var(--aside-right-border);
  transform: translateX(0);
  transition: all 100ms ease;
  z-index: 101;
  @media (max-width: 1025px) {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 101;
    height: 100%;
    background: var(--el-bg-color);
  }
}

.el-aside {
  width: auto;
  transition: all 100ms ease;
}

.layout {
  height: 100%;
  position: fixed;
  width: 100%;
  top: 0;
  left: 0;
  overflow: hidden;
}

.main-container {
  min-height: 100%;
  background: var(--el-bg-color);
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
}

.el-main {
  padding: 0;
}

.el-header {
  background: var(--el-bg-color);
  border-bottom: solid 1px var(--el-border-color);
  padding: 0 0 0 0;
  @media (max-width: 767px) {
    height: 50px;
  }
}

.overlay-show {
  position: fixed;
  top: 0;
  left: 0;
  width: 100vw;
  height: 100vh;
  background: rgba(0, 0, 0, 0.4);
  z-index: 99;
  transition: all 0.3s;
}

.overlay-hide {
  display: flex;
  pointer-events: none;
  opacity: 0;
}

</style>
