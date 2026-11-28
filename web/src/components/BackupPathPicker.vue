<script setup>
// 服务端磁盘路径选择弹窗：目录选择 / 备份文件选择
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { browseBackupPath } from '@/api/backup'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  mode: { type: String, default: 'dir' },
  initialPath: { type: String, default: '' },
  title: { type: String, default: '选择路径' },
})
const emit = defineEmits(['update:modelValue', 'confirm'])

const currentInput = ref('')
const current = ref('')
const parent = ref('')
const items = ref([])
const selected = ref('')
const loading = ref(false)

const isFileMode = computed(() => props.mode === 'file')
const selectedItem = computed(() => items.value.find((item) => item.path === selected.value) || null)
const canConfirm = computed(() => isFileMode.value
  ? selectedItem.value?.type === 'file'
  : true)
const confirmLabel = computed(() => {
  if (isFileMode.value) return '选择该文件'
  return selectedItem.value?.type === 'dir' ? '选择该目录' : '选择当前目录'
})

function formatBytes(bytes) {
  const value = Number(bytes || 0)
  if (!value) return '—'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`
  return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`
}
function formatTime(value) {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'
}
function close() {
  emit('update:modelValue', false)
}

async function browse(target) {
  const input = typeof target === 'string' ? target : currentInput.value
  loading.value = true
  try {
    const result = await browseBackupPath(input, props.mode)
    current.value = result.current || ''
    currentInput.value = result.current || ''
    parent.value = result.parent || ''
    items.value = result.items || []
    selected.value = ''
  } catch (error) {
    ElMessage.error(error.message || '目录浏览失败')
  } finally {
    loading.value = false
  }
}

function selectItem(row) {
  selected.value = row.path
}
function openItem(row) {
  if (row.type === 'dir') browse(row.path)
  else selected.value = row.path
}
function confirm() {
  let result = selected.value
  if (!isFileMode.value && !result) result = current.value
  if (!result) {
    ElMessage.warning(isFileMode.value ? '请先选择一个备份文件' : '请选择目录')
    return
  }
  emit('confirm', result)
  close()
}

watch(() => props.modelValue, (visible) => {
  if (visible) browse(props.initialPath || '')
})
</script>

<template>
  <el-dialog :model-value="modelValue" :title="title" width="760px" :close-on-click-modal="false"
    @update:model-value="$emit('update:modelValue', $event)">
    <div class="path-picker-toolbar">
      <el-input v-model="currentInput" clearable placeholder="输入目录路径，如 D:\backups 或 /opt/backups"
        @keyup.enter="browse()" />
      <el-button :loading="loading" @click="browse()">浏览</el-button>
      <el-button :disabled="!parent || parent === current" @click="browse(parent)">上级</el-button>
      <el-button @click="browse('')">默认目录</el-button>
    </div>

    <div class="path-picker-current">当前目录：{{ current || '—' }}</div>
    <el-table :data="items" size="small" border height="360" highlight-current-row
      @row-click="selectItem" @row-dblclick="openItem">
      <el-table-column label="名称" min-width="260" show-overflow-tooltip>
        <template #default="{ row }">
          <span :class="row.type === 'dir' ? 'path-dir' : 'path-file'">{{ row.name }}</span>
        </template>
      </el-table-column>
      <el-table-column label="类型" width="90">
        <template #default="{ row }">{{ row.type === 'dir' ? '目录' : '备份文件' }}</template>
      </el-table-column>
      <el-table-column label="大小" width="110">
        <template #default="{ row }">{{ row.type === 'file' ? formatBytes(row.size_bytes) : '—' }}</template>
      </el-table-column>
      <el-table-column label="修改时间" width="180">
        <template #default="{ row }">{{ row.type === 'file' ? formatTime(row.modified_at) : '—' }}</template>
      </el-table-column>
    </el-table>
    <div class="tip path-picker-tip">
      {{ isFileMode ? '单击选择备份文件，双击目录进入；仅显示 .dump / .sql 文件。' : '单击选择目录，双击进入；确认后自动带出所选路径。' }}
    </div>

    <template #footer>
      <el-button @click="close">取消</el-button>
      <el-button type="primary" :disabled="!canConfirm" @click="confirm">{{ confirmLabel }}</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.path-picker-toolbar { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.path-picker-current { margin-bottom: 8px; font-size: 12px; color: var(--el-text-color-secondary); }
.path-picker-tip { margin-top: 8px; }
.path-dir { color: var(--el-color-primary); }
.path-file { color: var(--el-text-color-primary); }
.tip { font-size: 12px; color: var(--el-text-color-secondary); }
</style>
