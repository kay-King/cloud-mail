<template>
  <div class="editor-box">
    <div class="editor-loading-mask" v-if="showLoading"><loading/></div>
    <textarea style="outline: none" :id="editorId" ref="editorRef"></textarea>
  </div>
</template>

<script setup>
import {ref, onMounted, onBeforeUnmount, watch, nextTick, shallowRef, defineEmits, computed} from 'vue';
import loading from "@/components/loading/index.vue";
import {useI18n} from 'vue-i18n'
import {useUiStore} from '@/store/ui.js'
import {useSettingStore} from '@/store/setting.js'

defineExpose({
  clearEditor,
  focus,
  getContent,
  ensureInit,
  whenReady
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
const editor = shallowRef(null);
const isInitialized = ref(false);
const readyCallbacks = [];

// 编辑器初始化完成后执行回调；已就绪则立即执行（用于 backReply 抓取等
// 必须读到规范化后内容的场景）
function whenReady(cb) {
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

let tinymceScriptPromise = null
function loadTinyMCE() {
  if (window.tinymce) return Promise.resolve()
  if (!tinymceScriptPromise) {
    tinymceScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/tinymce/tinymce.min.js';
      script.onload = resolve;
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
// 5 个按钮约 200px；窗口太窄放不下时工具栏横向滑动（scrolling 模式，
// 上游原版就是 scrolling；batch 35 改成 floating 才惹出折叠问题，现改回）；
// ≥768：全量工具，太窄时同样横向滑动。
function toolbarForWidth() {
  const w = window.innerWidth
  if (w < 768) return 'link image emoticons | preview fullscreen'
  return 'undo redo | bold italic underline | forecolor backcolor | fontsize | emoticons | alignleft aligncenter alignright alignjustify | outdent indent | bullist numlist | link image | table code preview fullscreen'
}

function initEditor() {
  showLoading.value = true
  window.tinymce.init({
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
      ed.on('init', () => {
        ed.setContent(props.defValue);
        isInitialized.value = true;
        showLoading.value = false;
        while (readyCallbacks.length) readyCallbacks.shift()();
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

      input.addEventListener('change', async (e) => {
        let file = e.target.files[0];
        const reader = new FileReader();
        reader.onload = () => {
          const id = 'blobid' + (new Date()).getTime();
          const blobCache = tinymce.activeEditor.editorUpload.blobCache;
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

/* 手机端工具栏按钮加文字标签（用户 2026-11-21 要求：图标加上文字）：
   只在窄屏（<768px）生效，桌面全量工具栏保持纯图标；
   用 ::after 加文字，不改按钮本身的行为与图标 */
@media (max-width: 767px) {
  :deep(.tox-tbtn[data-mce-name="link"]::after) { content: '链接'; }
  :deep(.tox-tbtn[data-mce-name="image"]::after) { content: '图片'; }
  :deep(.tox-tbtn[data-mce-name="emoticons"]::after) { content: '表情'; }
  :deep(.tox-tbtn[data-mce-name="preview"]::after) { content: '预览'; }
  :deep(.tox-tbtn[data-mce-name="fullscreen"]::after) { content: '全屏'; }
  :deep(.tox-tbtn[data-mce-name="link"]::after),
  :deep(.tox-tbtn[data-mce-name="image"]::after),
  :deep(.tox-tbtn[data-mce-name="emoticons"]::after),
  :deep(.tox-tbtn[data-mce-name="preview"]::after),
  :deep(.tox-tbtn[data-mce-name="fullscreen"]::after) {
    font-size: 13px;
    line-height: 1;
    margin-left: 4px;
    white-space: nowrap;
  }
}


:deep(.tox .tox-edit-area::before) {
  display: none;
}

</style>
