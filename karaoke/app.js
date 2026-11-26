const { api } = require('./utils/api')
const theme = require('./utils/theme')

App({
  globalData: {
    profile: null,
    themeClass: '',
  },

  // 登录态只依赖本地 token，不在这里发网络请求；
  // 真实校验发生在 utils/session.js 的 bootstrap 里（会打到 /api/profile/ensure）。
  onLaunch() {
    this.authReady = this.resolveLocalSession()
    this.globalData.themeClass = theme.getTheme().className
  },

  onShow() {
    this.authReady = this.resolveLocalSession()
  },

  resolveLocalSession() {
    if (!api.hasToken()) return Promise.resolve({ data: null })
    return Promise.resolve({ data: { user: { id: 'me', name: '' } } })
  },
})
