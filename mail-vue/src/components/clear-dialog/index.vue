<!-- 清除弹窗（邮件清除/附件清除共用）：一个输入框 + 选字段 + 匹配方式 + 日期 + 通知。
     fields: [{label, value}]；confirm 事件带 {field, text, type, startTime, endTime, notify, reason}，
     父组件处理完把 loading 置回 false 并关弹窗（v-model）。 -->
<template>
  <el-dialog v-model="visible" :title="title" width="360" append-to-body @closed="reset">
    <div class="clear-box">
      <el-input v-model="text" :placeholder="placeholder" clearable @keyup.enter="submit"/>
      <div class="clear-label">{{ t('clearField') }}</div>
      <el-radio-group v-model="field" class="clear-options">
        <el-radio-button v-for="f in fields" :key="f.value" :value="f.value">{{ f.label }}</el-radio-button>
      </el-radio-group>
      <div class="clear-label">{{ t('matchType') }}</div>
      <el-radio-group v-model="matchType" class="clear-options">
        <el-radio-button value="include">{{ t('matchInclude') }}</el-radio-button>
        <el-radio-button value="left">{{ t('matchLeading') }}</el-radio-button>
        <el-radio-button value="eq">{{ t('matchEqual') }}</el-radio-button>
      </el-radio-group>
      <el-date-picker popper-class="my-date-picker"
                      v-model="clearTime"
                      type="daterange"
                      :teleported="false"
                      unlink-panels
                      :range-separator="t('to')"
                      size="default"
      />
      <template v-if="notifyEnabled">
        <el-checkbox v-model="notify">{{ t('notifyUser') }}</el-checkbox>
        <el-input v-if="notify" v-model="reason" type="textarea" :rows="2" :maxlength="200"
                  :placeholder="t('deleteReason')"/>
      </template>
      <el-button :loading="loading" type="primary" class="clear-submit" @click="submit">{{ t('clear') }}</el-button>
    </div>
  </el-dialog>
</template>

<script setup>
import {computed, ref} from 'vue'
import {useI18n} from 'vue-i18n'
import {toUtc} from '@/utils/day.js'

const {t} = useI18n()

const props = defineProps({
  title: {type: String, required: true},
  fields: {type: Array, required: true},
  notifyEnabled: {type: Boolean, default: false},
  loading: {type: Boolean, default: false},
})
const visible = defineModel({type: Boolean, default: false})
const emit = defineEmits(['confirm'])

const text = ref('')
const field = ref(props.fields[0]?.value || '')
const matchType = ref('include')
const clearTime = ref(null)
const notify = ref(true)
const reason = ref('')

const placeholder = computed(() => {
  const label = props.fields.find(f => f.value === field.value)?.label || ''
  return t('clearByField', {field: label})
})

function reset() {
  text.value = ''
  field.value = props.fields[0]?.value || ''
  matchType.value = 'include'
  clearTime.value = null
  notify.value = true
  reason.value = ''
}

function submit() {
  if (props.loading) return
  if (!text.value.trim() && !clearTime.value) {
    visible.value = false
    return
  }
  emit('confirm', {
    field: field.value,
    text: text.value.trim(),
    type: matchType.value,
    startTime: clearTime.value ? toUtc(clearTime.value[0]).format('YYYY-MM-DD HH:mm:ss') : '',
    endTime: clearTime.value ? toUtc(clearTime.value[1]).add(1, 'day').format('YYYY-MM-DD HH:mm:ss') : '',
    notify: notify.value,
    reason: reason.value,
  })
}
</script>

<style scoped>
.clear-box {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.clear-label {
  font-size: 14px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.clear-options {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.clear-options :deep(.el-radio-button__inner) {
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  box-shadow: none;
}

.clear-box :deep(.el-date-editor.el-input__wrapper) {
  width: 100%;
}

.clear-submit {
  width: 100%;
}
</style>
