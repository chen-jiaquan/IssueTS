<script setup>
defineProps({
  user: { type: Object, default: () => ({}) },
  target: { type: String, default: 'h5' },
  featureFlags: { type: Object, default: () => ({}) },
})
const emit = defineEmits(['logout', 'notify'])

function disabledTip(name) {
  emit('notify', `${name}需企业主体或资质就绪后开通，当前 Demo 仅占位`)
}
</script>

<template>
  <div class="page">
    <div class="panel">
      <div class="row">
        <div class="login-logo" style="margin:0;width:48px;height:48px;font-size:18px">IT</div>
        <div class="grow">
          <div class="list-title">{{ user.person || '演示用户' }}</div>
          <div class="small muted">{{ user.username || 'demo' }} · {{ user.personnel_code || 'P0001' }} · {{ user.role || '管理员' }}</div>
          <div class="tiny muted" style="margin-top:4px">{{ user.role_code || 'ADMIN' }} · {{ (user.projects || []).join(', ') }}</div>
        </div>
        <span class="tag tag-blue">{{ target }}</span>
      </div>
    </div>

    <div class="panel">
      <div class="panel-title"><h2>登录方式</h2></div>
      <div class="list-card">
        <div class="row-between">
          <span>账号密码</span>
          <span class="tag tag-green">已启用</span>
        </div>
      </div>
      <div class="list-card" style="margin-top:10px">
        <div class="row-between">
          <span>微信小程序绑定</span>
          <button class="btn btn-sm" @click="disabledTip('微信开放平台移动应用')">待企业主体</button>
        </div>
        <div class="tiny muted" style="margin-top:6px">小程序内使用 wx.login + openid 绑定，不依赖 App 微信登录。</div>
      </div>
      <div class="list-card" style="margin-top:10px">
        <div class="row-between">
          <span>华为账号</span>
          <button class="btn btn-sm" @click="disabledTip('华为一键登录')">普通登录可用</button>
        </div>
        <div class="tiny muted" style="margin-top:6px">个人主体不支持一键登录获取手机号，使用账号登录/静默登录。</div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-title"><h2>个人版边界</h2></div>
      <div class="notice">
        当前为个人主体验证版：App 无微信登录、无微信支付；小程序仅一次性订阅；长期订阅、企业卖家名、团队账号均留待公司主体阶段。
      </div>
      <div class="section-label">已规划的企业迁移口子</div>
      <div class="small muted">
        平台 ID/证书配置化、身份绑定 provider 化、会话 client_type 化、推送通道抽象、功能开关预留。
      </div>
    </div>

    <button class="btn btn-danger btn-block" @click="emit('logout')">退出登录</button>
  </div>
</template>
