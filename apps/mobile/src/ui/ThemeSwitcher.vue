<script setup lang="ts">
// 三套主题：与后端 /api/config/theme-options 和网页端 ocean/paper/warm 契约一致。
// 后端只读且需要登录，未登录/离线时沿用本地三套；主题仅影响本机展示，不写服务端。
import { onMounted, onUnmounted, ref } from 'vue'
import { extendedApi } from '../core/api'

type ThemeKey = 'ocean' | 'paper' | 'warm'
type ThemeOption = { key: ThemeKey; label: string; desc: string; swatch: string[] }

const LOCAL_OPTIONS: ThemeOption[] = [
  { key: 'ocean', label: '深空蓝', desc: '沉稳深色 · 长时间盯屏', swatch: ['#111820', '#202a35', '#5aa2ff'] },
  { key: 'paper', label: '云白', desc: '明亮浅色 · 投屏与打印', swatch: ['#f4f7fb', '#eef3f9', '#2563eb'] },
  { key: 'warm', label: '暖砂', desc: '柔和暖色 · 阅读与汇报', swatch: ['#f7f3ec', '#efe6d6', '#a9551f'] },
]
const VALID: ThemeKey[] = LOCAL_OPTIONS.map((o) => o.key)

function readCurrent(): ThemeKey {
  try {
    const saved = localStorage.getItem('theme')
    if (VALID.includes(saved as ThemeKey)) return saved as ThemeKey
  } catch { /* 隐私模式/受限 WebView 下忽略存储异常 */ }
  return 'ocean'
}
function applyTheme(key: ThemeKey): void {
  try { localStorage.setItem('theme', key) } catch { /* 同上：内存态仍生效 */ }
  document.documentElement.dataset.theme = key
}

const open = ref(false)
const current = ref<ThemeKey>(readCurrent())
const options = ref<ThemeOption[]>([...LOCAL_OPTIONS])
const root = ref<HTMLElement | null>(null)

function onDocClick(e: MouseEvent): void {
  if (root.value && !root.value.contains(e.target as Node)) open.value = false
}
function choose(key: ThemeKey): void {
  current.value = key
  applyTheme(key)
  open.value = false
}

onMounted(() => {
  applyTheme(current.value)
  document.addEventListener('click', onDocClick)
  void extendedApi.themeOptions().then((rows) => {
    if (!Array.isArray(rows) || !rows.length) return
    options.value = LOCAL_OPTIONS.map((o) => {
      const hit = (rows as { key?: string; label?: string }[]).find((r) => r.key === o.key)
      return hit?.label ? { ...o, label: hit.label } : o
    })
  }).catch(() => { /* 未登录或后端不可用时沿用本地三套 */ })
})
onUnmounted(() => document.removeEventListener('click', onDocClick))
</script>

<template>
  <div ref="root" class="theme-switch">
    <button class="theme-trigger" type="button" @click.stop="open = !open">主题</button>
    <div v-if="open" class="theme-pop" @click.stop>
      <div class="theme-pop-title">界面配色</div>
      <button
        v-for="o in options"
        :key="o.key"
        type="button"
        class="theme-opt"
        :class="{ 'theme-opt--on': current === o.key }"
        @click="choose(o.key)"
      >
        <span class="theme-swatch"><i v-for="(c, i) in o.swatch" :key="i" :style="{ background: c }" /></span>
        <span class="theme-text"><b>{{ o.label }}</b><small>{{ o.desc }}</small></span>
        <span class="theme-check">✓</span>
      </button>
      <p class="theme-hint">仅在本机生效，切换后立即应用</p>
    </div>
  </div>
</template>

<style scoped>
.theme-switch { position: relative; margin-left: auto; }
.theme-trigger { padding: 4px 10px; font-size: 12px; border: 1px solid var(--border, #eef0f3); border-radius: 14px; background: var(--surface, #fff); color: var(--text, #1f2937); }
.theme-pop { position: absolute; right: 0; top: 30px; z-index: 100; width: 236px; padding: 8px; border: 1px solid var(--border, #eef0f3); border-radius: 8px; background: var(--surface, #fff); box-shadow: 0 8px 24px rgba(0, 0, 0, .18); }
.theme-pop-title { font-size: 12px; font-weight: 600; color: var(--muted, #6b7280); margin-bottom: 6px; }
.theme-opt { display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 8px; margin-bottom: 4px; border: 1px solid var(--border, #eef0f3); border-radius: 7px; background: var(--surface, #fff); color: var(--text, #1f2937); text-align: left; }
.theme-opt--on { border-color: var(--accent, #2563eb); background: rgba(var(--accent-rgb, 37, 99, 235), .10); }
.theme-swatch { display: inline-flex; width: 32px; height: 22px; border-radius: 5px; overflow: hidden; border: 1px solid var(--border, #eef0f3); flex: none; }
.theme-swatch i { flex: 1; }
.theme-text { display: flex; flex-direction: column; line-height: 1.3; min-width: 0; }
.theme-text b { font-size: 12px; }
.theme-text small { font-size: 10px; color: var(--muted, #6b7280); }
.theme-check { margin-left: auto; color: var(--accent, #2563eb); opacity: 0; }
.theme-opt--on .theme-check { opacity: 1; }
.theme-hint { margin: 4px 0 0; font-size: 10px; color: var(--muted, #6b7280); }
</style>
