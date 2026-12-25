// 与 H5 ThemeSwitcher 及后端 /api/config/theme-options 对齐的三套配色。
// 仅在本机生效：写入本地存储并同步导航栏/标签栏配色。
const THEME_OPTIONS = [
  { key: 'ocean', label: '深空蓝', desc: '沉稳深色 · 长时间盯屏', navBg: '#111820', tabBg: '#ffffff', accent: '#2563eb', bg: '#f5f7fa' },
  { key: 'paper', label: '云白', desc: '明亮浅色 · 投屏与打印', navBg: '#f4f7fb', tabBg: '#ffffff', accent: '#2563eb', bg: '#f4f7fb' },
  { key: 'warm', label: '暖砂', desc: '柔和暖色 · 阅读与汇报', navBg: '#f7f3ec', tabBg: '#f7f3ec', accent: '#a9551f', bg: '#f7f3ec' },
]

function readTheme() {
  let saved = ''
  try { saved = wx.getStorageSync('theme') } catch (e) { saved = '' }
  const hit = THEME_OPTIONS.find((o) => o.key === saved)
  return hit ? hit.key : 'ocean'
}

function applyTheme(key) {
  const opt = THEME_OPTIONS.find((o) => o.key === key) || THEME_OPTIONS[0]
  try { wx.setStorageSync('theme', opt.key) } catch (e) { /* 存储不可用时仅内存态生效 */ }
  try {
    wx.setNavigationBarColor({ frontColor: opt.key === 'ocean' ? '#ffffff' : '#000000', backgroundColor: opt.navBg })
    wx.setBackgroundColor({ backgroundColor: opt.bg })
    wx.setTabBarStyle({ color: '#8a94a6', selectedColor: opt.accent, backgroundColor: opt.tabBg, borderStyle: 'black' })
  } catch (e) { /* 未进入页面或开发者工具不支持时忽略 */ }
  return opt.key
}

module.exports = { THEME_OPTIONS, readTheme, applyTheme }
