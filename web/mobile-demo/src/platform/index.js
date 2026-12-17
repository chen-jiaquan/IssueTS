// 0.5a 平台适配层：业务代码只依赖这里暴露的统一接口。
// 当前 H5 Demo 使用浏览器实现；正式工程迁移到 uni-app x 后，按条件编译替换各端实现。

function readTarget() {
  if (typeof window !== 'undefined' && window.__MOBILE_DEMO_TARGET__) {
    return window.__MOBILE_DEMO_TARGET__
  }
  return 'h5'
}

export const target = readTarget()

export const TARGETS = ['h5', 'android', 'ios', 'mp-weixin', 'app-harmony']

export const featureFlags = {
  wechatAppLogin: false,
  wechatPay: false,
  longTermSubscribe: false,
  huaweiOneTapLogin: false,
  enterpriseSeller: false,
}

// #ifdef MP-WEIXIN
// 小程序实现：wx.login / wx.requestSubscribeMessage / wx.chooseMedia / wx.downloadFile
// #endif

// #ifdef APP-HARMONY
// 鸿蒙实现：华为账号 / Push Kit / 鸿蒙文件能力 / ArkTS 插件
// #endif

// #ifdef APP-PLUS
// Android / iOS 原生实现：FCM / APNs / 原生图片选择 / 系统文件打开
// #endif

const memory = new Map()

export const secureStore = {
  get(key) {
    if (memory.has(key)) return memory.get(key)
    if (typeof localStorage !== 'undefined') return localStorage.getItem(key)
    return null
  },
  set(key, value) {
    memory.set(key, value)
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value)
  },
  remove(key) {
    memory.delete(key)
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key)
  },
}

export const platform = {
  target,
  targets: TARGETS,
  featureFlags,

  async uploadImage(file) {
    // 正式端：Android/iOS/Harmony 调原生压缩后上传；小程序调 chooseMedia + uploadFile。
    return {
      ok: true,
      url: `mock://${file?.name || 'uploaded'}-${Date.now()}.png`,
      target,
    }
  },

  async requestSubscribe(templateId) {
    if (!templateId) return { ok: false, reason: 'NO_TEMPLATE' }
    if (featureFlags.longTermSubscribe) return { ok: true, mode: 'long' }
    return { ok: true, mode: 'once', quota: 1, templateId }
  },

  async openFile(url) {
    // 小程序需在真机验证 downloadFile + openDocument；鸿蒙走系统文件能力。
    return { ok: !!url, url, target }
  },

  notify(message) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('mobile-demo:notify', { detail: message }))
    }
  },
}
