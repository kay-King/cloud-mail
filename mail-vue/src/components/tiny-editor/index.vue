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
  repaint,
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
  // 初始化，floating 工具栏的溢出计算会按 0 宽算，个别手机上工具栏不折进「…」；
  // 等写信窗打开、可见了再初始化（ensureInit），工具栏才能正确折叠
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

// 按窗口大小选工具集（照列表顶栏按实测宽度收进 ⋯ 的做法）：
// 窗口 <350（小屏手机）：5 个常用 + ⋯ 菜单（其余工具收进菜单）；
// 350–767：加前景/背景色 + ⋯ 菜单，实测 7 工具内容宽 307px
// （366px 窗口容器 336px，⋯ 放进最后一组不另起分隔，省宽度）；
// ≥768：全量工具，floating 折叠。手机端不再靠 floating 的溢出计算
// （个别手机上不生效），工具集本身就是放得下的，⋯ 是自定义菜单按钮。
function toolbarForWidth() {
  const w = window.innerWidth
  if (w < 350) return 'undo redo | bold italic underline moremenu'
  if (w < 768) return 'undo redo | bold italic underline | forecolor backcolor moremenu'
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
    toolbar_mode: 'floating',
    font_size_formats: '8px 10px 12px 14px 16px 18px 24px 36px',
    emoticons_search: false,
    language: language.value,
    language_load: true,
    menubar: false,
    license_key: 'gpl',
    noneditable_class: 'mceNonEditable',
    setup: (ed) => {
      editor.value = ed;
      // 「更多工具」菜单按钮（手机端工具栏的 ⋯）：其余工具收在这里，
      // 全部走 execCommand，不靠 floating 的溢出计算（个别手机上不生效）
      ed.ui.registry.addMenuButton('moremenu', {
        text: '⋯',
        tooltip: '更多工具',
        fetch: (callback) => {
          const cmd = (c, v) => () => ed.execCommand(c, false, v);
          callback([
            {type: 'nestedmenuitem', text: '字号', getSubmenuItems: () => ['12px', '14px', '16px', '18px', '24px', '36px'].map(s => ({type: 'menuitem', text: s, onAction: cmd('FontSize', s)}))},
            {type: 'menuitem', text: '表情', icon: 'emoji', onAction: cmd('mceEmoticons')},
            {type: 'separator'},
            {type: 'nestedmenuitem', text: '对齐', getSubmenuItems: () => [
              {type: 'menuitem', text: '左对齐', icon: 'align-left', onAction: cmd('JustifyLeft')},
              {type: 'menuitem', text: '居中', icon: 'align-center', onAction: cmd('JustifyCenter')},
              {type: 'menuitem', text: '右对齐', icon: 'align-right', onAction: cmd('JustifyRight')},
              {type: 'menuitem', text: '两端对齐', icon: 'align-justify', onAction: cmd('JustifyFull')},
            ]},
            {type: 'menuitem', text: '项目符号', icon: 'unordered-list', onAction: cmd('InsertUnorderedList')},
            {type: 'menuitem', text: '编号', icon: 'ordered-list', onAction: cmd('InsertOrderedList')},
            {type: 'menuitem', text: '减少缩进', icon: 'outdent', onAction: cmd('Outdent')},
            {type: 'menuitem', text: '增加缩进', icon: 'indent', onAction: cmd('Indent')},
            {type: 'separator'},
            {type: 'menuitem', text: '插入链接', icon: 'link', onAction: cmd('mceLink')},
            {type: 'menuitem', text: '插入图片', icon: 'image', onAction: cmd('mceImage')},
            {type: 'menuitem', text: '插入表格', icon: 'table', onAction: () => ed.execCommand('mceInsertTable', false, {rows: 2, columns: 2})},
            {type: 'separator'},
            {type: 'menuitem', text: '源代码', icon: 'code', onAction: cmd('mceCodeEditor')},
            {type: 'menuitem', text: '预览', icon: 'preview', onAction: cmd('mcePreview')},
            {type: 'menuitem', text: '全屏', icon: 'fullscreen', onAction: cmd('mceFullScreen')},
          ]);
        }
      });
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

function repaint() {
  if (editor.value && isInitialized.value) {
    editor.value.execCommand('mceRepaint')
  }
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

/* ⋯ 菜单按钮收窄：TinyMCE 给菜单按钮加 16px 下拉小箭头，按钮实测 46px 宽，
   366px 下 7 工具 + ⋯ 共 342px 超出 336px 容器，floating 会把整组折掉；
   ⋯ 本身已表意，藏掉小箭头后按钮约 22px，总宽约 318px，放得下 */
:deep(.tox-tbtn[data-mce-name="moremenu"] .tox-tbtn__select-chevron) {
  display: none;
}

/* ⋯ 文字 span 自带左右各 4px margin，清掉后按钮 30px→22px，
   组宽和 337px→329px，366px 容器 336px 放得下，floating 不再折叠 */
:deep(.tox-tbtn[data-mce-name="moremenu"] .tox-tbtn__select-label) {
  margin: 0 !important;
}

:deep(.tox .tox-edit-area::before) {
  display: none;
}

</style>
