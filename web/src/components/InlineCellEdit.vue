<script setup>
import { computed, ref, nextTick } from 'vue'

const props = defineProps({
  modelValue: { type: [String, Number, Boolean], default: '' },
  type: { type: String, default: 'text' },
  options: { type: Array, default: () => [] },
})
const emit = defineEmits(['save', 'cancel'])

// 选项既支持纯文本，也支持 { value, label }（人员下拉提交编码、展示姓名）
const normalizedOptions = computed(() => props.options.map((o) => (
  o && typeof o === 'object'
    ? { value: o.value, label: o.label ?? String(o.value) }
    : { value: o, label: String(o) }
)))
const draft = ref(props.modelValue ?? '')
const inputRef = ref(null)

function commit(value) {
  const next = value === null || value === undefined ? '' : value
  if (String(next) === String(props.modelValue ?? '')) emit('cancel')
  else emit('save', next)
}

function onKeydown(e) {
  if (e.key === 'Enter') {
    e.preventDefault()
    commit(draft.value)
  } else if (e.key === 'Escape') {
    e.preventDefault()
    emit('cancel')
  }
}

function onBlur() {
  commit(draft.value)
}

nextTick(() => {
  const el = inputRef.value
  if (!el || typeof el.focus !== 'function') return
  el.focus()
  const input = el.input || el.$el?.querySelector?.('input, textarea')
  if (input && typeof input.select === 'function') input.select()
})
</script>

<template>
  <div class="inline-edit-cell" @click.stop @dblclick.stop>
    <el-switch v-if="type === 'boolean'" ref="inputRef" :model-value="!!modelValue" size="small"
      active-text="是" inactive-text="否" @change="commit" />
    <el-select v-else-if="type === 'select'" ref="inputRef" :model-value="modelValue" filterable clearable
      default-first-option size="small" class="inline-edit-control"
      @change="commit" @visible-change="(v) => !v && emit('cancel')" @keydown.esc.stop="emit('cancel')">
      <el-option v-for="o in normalizedOptions" :key="o.value" :value="o.value" :label="o.label" />
    </el-select>
    <el-date-picker v-else-if="type === 'date'" :model-value="modelValue" type="date"
      format="YYYY-MM-DD" value-format="YYYY-MM-DD" size="small" class="inline-edit-control" @change="commit"
      @visible-change="(v) => !v && emit('cancel')" @keydown.esc.stop="emit('cancel')" />
    <el-input-number v-else-if="type === 'number'" ref="inputRef" :model-value="modelValue"
      :controls="false" size="small" class="inline-edit-control" @change="commit"
      @keydown.esc.stop="emit('cancel')" />
    <el-input v-else ref="inputRef" v-model="draft"
      :type="type === 'textarea' ? 'textarea' : 'text'"
      :autosize="type === 'textarea' ? { minRows: 1, maxRows: 4 } : undefined"
      size="small" class="inline-edit-control"
      @keydown="onKeydown" @blur="onBlur" />
  </div>
</template>

<style scoped>
.inline-edit-cell { width: 100%; display: flex; align-items: center; }
.inline-edit-control { width: 100%; }
</style>
