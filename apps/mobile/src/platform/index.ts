// 平台适配层：业务代码只依赖这里暴露的统一接口。
// 正式工程按条件编译替换各端实现；当前为 H5/骨架基线实现。
// 决策：iOS DEFERRED（延后），仅保留占位分支，不参与三端编译与验收。
import type { Issue } from '../core/dto'

export type Target = 'h5' | 'android' | 'app-harmony' | 'mp-weixin' | 'ios'

export const TARGETS: Target[] = ['h5', 'android', 'app-harmony', 'mp-weixin', 'ios']

/** 个人主体边界：企业能力一律关闭。 */
export const featureFlags = {
  wechatAppLogin: false,
  wechatPay: false,
  longTermSubscribe: false,
  huaweiOneTapLogin: false,
  enterpriseSeller: false,
}

// #ifdef APP-PLUS
// Android 实现：系统安全存储 / 原生图片选择 / 文件打开 / FCM（个人主体限制见限制清单）。
// #endif

// #ifdef APP-HARMONY
// HarmonyOS NEXT 实现：华为账号 / Push Kit / 鸿蒙文件能力 / ArkTS 插件。
// #endif

// #ifdef MP-WEIXIN
// 微信小程序实现：wx.login / wx.requestSubscribeMessage / wx.chooseMedia / wx.downloadFile。
// #endif

// #ifdef APP-IOS
// DEFERRED（延后）：Apple 付费账号暂不申请，真机/TestFlight/上架暂不开放验证。
// 仅保留占位，恢复条件：用户明确要求恢复 iOS 或进入正式 iOS 发版阶段。
// #endif

const memoryStore = new Map<string, string>()

export const secureStore = {
  get(key: string): string | null {
    if (memoryStore.has(key)) return memoryStore.get(key) ?? null
    if (typeof localStorage !== 'undefined') return localStorage.getItem(key)
    return null
  },
  set(key: string, value: string): void {
    memoryStore.set(key, value)
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value)
  },
  remove(key: string): void {
    memoryStore.delete(key)
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key)
  },
}

export const platform = {
  target: 'h5' as Target,
  targets: TARGETS,
  featureFlags,

  async uploadImage(file: { name?: string }): Promise<{ ok: boolean; url: string; target: Target }> {
    // 正式端：Android/Harmony 原生压缩后上传；小程序 chooseMedia + uploadFile。
    return { ok: true, url: `pending://${file?.name || 'uploaded'}-${Date.now()}`, target: this.target }
  },

  async requestSubscribe(templateId?: string): Promise<{ ok: boolean; mode?: string; templateId?: string; reason?: string }> {
    if (!templateId) return { ok: false, reason: 'NO_TEMPLATE' }
    if (featureFlags.longTermSubscribe) return { ok: true, mode: 'long', templateId }
    return { ok: true, mode: 'once', templateId }
  },

  async openFile(url: string): Promise<{ ok: boolean; url: string; target: Target }> {
    return { ok: !!url, url, target: this.target }
  },

  notify(message: string): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('mobile:notify', { detail: message }))
    }
  },
}

// 供条件编译替换的占位类型引用，避免未使用导入告警并固化 Issue 契约。
export type PlatformIssue = Issue
