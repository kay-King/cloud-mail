<template>
  <div class="editor-box">
    <div class="editor-loading-mask" v-if="showLoading"><loading/></div>
    <textarea style="outline: none" :id="editorId" ref="editorRef"></textarea>
  </div>
</template>

<script setup lang="ts">
import type { Editor } from '../../../public/tinymce/tinymce'
import {ref, onMounted, onBeforeUnmount, watch, nextTick, shallowRef, defineEmits, computed} from 'vue';
import loading from "@/components/loading/index.vue";
import {useI18n} from 'vue-i18n'
import {useUiStore} from '@/store/ui'
import {useSettingStore} from '@/store/setting'

defineExpose({
  clearEditor,
  focus,
  getContent,
  ensureInit,
  whenReady,
  closeTopDialog
})

const props = defineProps({
  defValue: {
    type: String,
    default: ''
  },
  editorId: {
    type: String,
    default: () => `editor-${Date.now()}`
  }
});


const {locale} = useI18n()
const emit = defineEmits(['change','focus']);
const editor = shallowRef<Editor | null>(null);
const isInitialized = ref(false);
const readyCallbacks: (() => void)[] = [];

// 编辑器初始化完成后执行回调；已就绪则立即执行（用于 backReply 抓取等
// 必须读到规范化后内容的场景）
function whenReady(cb: () => void) {
  if (isInitialized.value) cb()
  else readyCallbacks.push(cb)
}
const editorRef = ref(null);
const showLoading = ref(true); // 初始即加载中：脚本加载 + 初始化完成前都显示转圈，init 事件才消失
const uiStore = useUiStore();
const settingStore = useSettingStore();

onMounted(() => {
  // 只预加载 TinyMCE 脚本，不初始化：编辑器在隐藏状态（写信窗 v-show 关闭时）
  // 初始化，尺寸计算会按 0 宽算错；等写信窗打开、可见了再初始化（ensureInit）
  loadTinyMCE();
});

onBeforeUnmount(() => {
  destroyEditor();
});

watch(() => props.defValue, (newValue) => {
  if (editor.value && editor.value.getContent() !== newValue) {
    editor.value.setContent(newValue);
  }
});

watch(() => [uiStore.dark, settingStore.lang], () => {
  if (!hasInit) return;
  destroyEditor();
  initEditor();
});

const language = computed(() => {
  if (locale.value === 'zh') {
    return 'zh_CN'
  }

  return 'en'
})

function clearEditor() {
  if (editor.value && isInitialized.value) {
    editor.value.setContent('');
  }
}

let tinymceScriptPromise: Promise<void> | null = null
function loadTinyMCE() {
  if (window.tinymce) return Promise.resolve()
  if (!tinymceScriptPromise) {
    tinymceScriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/tinymce/tinymce.min.js';
      script.onload = () => resolve();
      script.onerror = reject;
      document.head.appendChild(script);
    })
  }
  return tinymceScriptPromise
}

let hasInit = false
function ensureInit() {
  if (hasInit) return
  hasInit = true
  initTinyMCE()
}

function initTinyMCE() {
  if (window.tinymce) {
    initEditor();
    return
  }
  // textarea 常驻在 DOM 里，脚本到后直接初始化，不用等重渲染
  loadTinyMCE().then(() => {
    initEditor();
  }).catch(() => {
    showLoading.value = false;
    hasInit = false;
  })
}

// 按窗口大小选工具集：
// 手机端（<768）只留插入链接/图片、表情、预览、全屏（用户 2026-11-21 定：
// 像谷歌邮箱那样不要工具栏，但插入/预览/全屏需要，表情也可以要，
// 调整格式的功能都不要，插入表格也不要）；
// 手机端用自定义按钮（linktext 等）：Fluent 细线图标 + 原生文字，
// TinyMCE 自带图标太粗、与 App 其余图标不统一，::after 加文字会溢出；
// 窗口太窄放不下时工具栏横向滑动（scrolling 模式，上游原版就是 scrolling）；
// ≥768：全量工具（内置按钮），太窄时同样横向滑动。
function toolbarForWidth() {
  const w = window.innerWidth
  if (w < 768) return 'linktext imagetext emoticonstext previewtext fstext'
  return 'undo redo | bold italic underline | forecolor backcolor | fontsize | emoticons | alignleft aligncenter alignright alignjustify | outdent indent | bullist numlist | link image | table code preview fullscreen'
}

function initEditor() {
  showLoading.value = true
  window.tinymce?.init({
    selector: `#${props.editorId}`,
    statusbar: false,
    height: "100%",
    auto_focus: true,
    //relative_urls: false,  //阻止 img标签域名和网站域名相同 自动把链接转换相对路径
    //remove_script_host: false, // 阻止删除 URL 中的域名
    forced_root_block: 'div',
    skin: `${uiStore.dark ? 'oxide-dark' : 'oxide'}`,
    content_css: `/tinymce/css/index.css,${uiStore.dark ? 'dark' : 'default'}`,
    content_style: `:root {
         --scrollbar-track-color: ${uiStore.dark ? '#141414' : '#FFFFFF'};
         --scrollbar-thumb-color: ${uiStore.dark ? '#8D9095' : '#A8ABB2'};
    }`,
    plugins: 'link image advlist lists  emoticons fullscreen  table preview code',
    toolbar: toolbarForWidth(),
    toolbar_mode: 'scrolling',
    font_size_formats: '8px 10px 12px 14px 16px 18px 24px 36px',
    emoticons_search: false,
    language: language.value,
    language_load: true,
    menubar: false,
    license_key: 'gpl',
    noneditable_class: 'mceNonEditable',
    setup: (ed) => {
      editor.value = ed;
      // 手机端自定义按钮：Fluent 细线图标 + 原生文字（图标来自 Iconify
      // fluent 20-regular，2026-11-21 取；TinyMCE 自带图标太粗不统一，
      // ::after 加文字会溢出盖到下一个按钮，故用原生 text）
      const fluentIcons = {
        'fluent-link': 'M8 6a.5.5 0 0 1 .09.992L8 7H6a3 3 0 0 0-.197 5.994L6 13h2a.5.5 0 0 1 .09.992L8 14H6a4 4 0 0 1-.22-7.994L6 6zm6 0a4 4 0 0 1 .22 7.994L14 14h-2a.5.5 0 0 1-.09-.992L12 13h2a3 3 0 0 0 .197-5.994L14 7h-2a.5.5 0 0 1-.09-.992L12 6zM6 9.5h8a.5.5 0 0 1 .09.992L14 10.5H6a.5.5 0 0 1-.09-.992zh8z',
        'fluent-image': 'M14 7.5a1.5 1.5 0 1 1-3 0a1.5 1.5 0 0 1 3 0m-1 0a.5.5 0 1 0-1 0a.5.5 0 0 0 1 0M3 6a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zm3-2a2 2 0 0 0-2 2v8c0 .373.102.722.28 1.02l4.669-4.588a1.5 1.5 0 0 1 2.102 0l4.67 4.588A2 2 0 0 0 16 14V6a2 2 0 0 0-2-2zm0 12h8c.37 0 .715-.1 1.012-.274l-4.662-4.58a.5.5 0 0 0-.7 0l-4.662 4.58A2 2 0 0 0 6 16',
        'fluent-emoji': 'M18 10a8 8 0 1 0-16 0a8 8 0 0 0 16 0M3 10a7 7 0 1 1 14 0a7 7 0 0 1-14 0m10.5-1.5a1 1 0 1 0-2 0a1 1 0 0 0 2 0m-5 0a1 1 0 1 0-2 0a1 1 0 0 0 2 0m-1.611 4.015a.5.5 0 1 0-.778.629A5 5 0 0 0 10 15c1.57 0 2.973-.725 3.889-1.856a.5.5 0 1 0-.778-.63A4 4 0 0 1 10 14a4 4 0 0 1-3.111-1.485',
        'fluent-eye': 'M3.26 11.602C3.942 8.327 6.793 6 10 6s6.057 2.327 6.74 5.602a.5.5 0 0 0 .98-.204C16.943 7.673 13.693 5 10 5s-6.943 2.673-7.72 6.398a.5.5 0 0 0 .98.204M10 8a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7m-2.5 3.5a2.5 2.5 0 1 1 5 0a2.5 2.5 0 0 1-5 0',
        'fluent-expand': 'M3.5 3a.5.5 0 0 0-.5.5v4a.5.5 0 0 0 1 0V4.707l3.146 3.147a.5.5 0 1 0 .708-.708L4.707 4H7.5a.5.5 0 0 0 0-1zm0 14a.5.5 0 0 1-.5-.5v-4a.5.5 0 0 1 1 0v2.793l3.146-3.147a.5.5 0 0 1 .708.708L4.707 16H7.5a.5.5 0 0 1 0 1zM17 3.5a.5.5 0 0 0-.5-.5h-4a.5.5 0 0 0 0 1h2.793l-3.147 3.146a.5.5 0 0 0 .708.708L16 4.707V7.5a.5.5 0 0 0 1 0zM16.5 17a.5.5 0 0 0 .5-.5v-4a.5.5 0 0 0-1 0v2.793l-3.146-3.147a.5.5 0 0 0-.708.708L15.293 16H12.5a.5.5 0 0 0 0 1z',
      };
      for (const [name, d] of Object.entries(fluentIcons)) {
        ed.ui.registry.addIcon(name, `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 20 20"><path fill="currentColor" d="${d}"/></svg>`);
      }
      const cmdBtn = (name: string, text: string, icon: string, cmd: string) => ed.ui.registry.addButton(name, {
        text, icon, tooltip: text, onAction: () => ed.execCommand(cmd)
      });
      cmdBtn('linktext', '链接', 'fluent-link', 'mceLink');
      cmdBtn('imagetext', '图片', 'fluent-image', 'mceImage');
      cmdBtn('emoticonstext', '表情', 'fluent-emoji', 'mceEmoticons');
      cmdBtn('previewtext', '预览', 'fluent-eye', 'mcePreview');
      cmdBtn('fstext', '全屏', 'fluent-expand', 'mceFullScreen');
      ed.on('init', () => {
        ed.setContent(props.defValue);
        isInitialized.value = true;
        showLoading.value = false;
        while (readyCallbacks.length) readyCallbacks.shift()?.();
      });
      ed.on('input change', () => {
        const content = ed.getContent();
        const text = ed.getContent({format: 'text'});
        emit('change', content, text);
      });
      ed.on('focus', () => {
        emit('focus', focus);
      })
    },
    autofocus: true,
    branding: false,
    file_picker_types: 'image',
    image_dimensions: false,
    image_description: false,
    link_title: false,
    dialog_type: 'none',
    file_picker_callback: (callback, value, meta) => {
      const input = document.createElement('input');
      input.setAttribute('type', 'file');
      input.setAttribute('accept', 'image/*');

      input.addEventListener('change', () => {
        const file = input.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const id = 'blobid' + (new Date()).getTime();
          const blobCache = editor.value?.editorUpload.blobCache;
          if (!blobCache || typeof reader.result !== "string") return;
          const base64 = reader.result.split(',')[1];
          const blobInfo = blobCache.create(id, file, base64);
          blobCache.add(blobInfo);

          callback(blobInfo.blobUri(), {title: file.name});
        }
        reader.readAsDataURL(file);
      });

      input.click();
    }
  });
}

function focus() {
  nextTick(() => {
    if (editor.value && isInitialized.value) editor.value.focus()
  })
}

function getContent() {
  // 未初始化完时编辑器不可输入，内容就是 defValue；直接读会报 getRng 错
  // 且返回空，导致未改动回复也弹存草稿确认
  if (!editor.value || !isInitialized.value) return props.defValue
  return editor.value.getContent()
}

// 关最上层编辑器弹窗/全屏（返回键用）：有则关掉并返回 true，没有返回 false。
// 弹窗先关（它在最上层），再退全屏。判断走 DOM：弹窗 .tox-dialog，
// 全屏 .tox-tinymce.tox-fullscreen（TinyMCE 全屏时挂在编辑器容器上的类）。
function closeTopDialog() {
  if (!editor.value || !isInitialized.value) return false
  const ed = editor.value
  const dialog = document.querySelector('.tox-dialog')
  if (dialog) {
    if (ed.windowManager && typeof ed.windowManager.close === 'function') {
      ed.windowManager.close()
    } else {
      const btn = dialog.querySelector<HTMLElement>('.tox-dialog__header button')
      if (btn) btn.click()
    }
    return true
  }
  if (document.querySelector('.tox-tinymce.tox-fullscreen')) {
    ed.execCommand('mceFullScreen')
    return true
  }
  return false
}

function destroyEditor() {
  if (editor.value) {
    editor.value.destroy();
    editor.value = null;
  }
}
</script>

<style lang="scss" scoped>
.editor-box {
  height: 100%;
  width: 100%;
  position: relative;
}

// 初始化完成前的转圈遮罩：盖住空白 textarea，初始化完成（init 事件）才消失
.editor-loading-mask {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--el-bg-color);
}

:deep(.tox-tbtn.tox-tbtn--select.tox-tbtn--bespoke) {
  width: 80px !important;
}

:deep(.tox.tox-tinymce.tox-fullscreen) {
  padding-right: 15px;
  padding-left: 15px;
  padding-bottom: 15px;
  background: var(--el-bg-color);
  @media (max-width: 767px) {
    padding-right: 10px;
    padding-left: 10px;
    padding-bottom: 10px;
  }
}

:deep(.tox-tinymce) {
  border: none;
  border-radius: 0;
}

:deep(.tox-toolbar__group) {
  padding-left: 0 !important;
  margin: 0 !important;
}

:deep(.tox-tbtn) {
  margin: 0 !important;
}

/* 手机端工具栏按钮收紧 + 间距统一：5 个带文字按钮原本共 352px，
   366px 窗口容器 336px，放不下会把全屏按钮切掉 16px；
   内边距 4px（已是 TinyMCE 默认，收了也没变）+ 文字标签右边 margin 清零
   （.tox-tbtn__select-label 自带左右各 4px，左边留 4px 当图标文字间距），
   每按钮省 4px；再把分组符号去掉合成一组（组间 12px 空隙没了），
   按钮间统一留 3px（相邻按钮 margin-left），共约 332px 放得下 */
@media (max-width: 767px) {
  :deep(.tox-tbtn) {
    padding-left: 4px !important;
    padding-right: 4px !important;
  }
  :deep(.tox-tbtn .tox-tbtn__select-label) {
    margin: 0 0 0 4px !important;
  }
  :deep(.tox-tbtn + .tox-tbtn) {
    margin-left: 3px !important;
  }
}



:deep(.tox .tox-edit-area::before) {
  display: none;
}

</style>
