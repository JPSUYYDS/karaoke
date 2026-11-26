const { api, resolveUrl } = require('../../utils/api')
const { uploadAvatarFile } = require('../../utils/avatar')
const theme = require('../../utils/theme')

// 昵称还是「来宾xxxx」或头像是空的，就当没完善过资料，登录后引导一步填写
function needsProfile(profile) {
  if (!profile) return true
  const name = profile.nickname || ''
  const avatar = profile.avatar_url || ''
  return !avatar || !name || /^来宾/.test(name)
}

Page({
  data: {
    checking: true,
    busy: '',
    errorText: '',
    themeClass: '',
    // 资料补全步骤
    setupMode: false,
    setupNickname: '',
    setupAvatar: '',
    setupPreview: '',
    setupUploading: false,
    setupSaving: false,
    setupInitial: '微',
  },

  onShow() {
    theme.applyTo(this)
    this.checkSession()
  },

  // 有 token 就用 /api/profile/ensure 验一次，失效则回落到登录态
  async checkSession() {
    if (!api.hasToken()) {
      this.setData({ checking: false })
      return
    }
    const res = await api.ensureProfile('')
    if (res.ok) {
      getApp().globalData.profile = res.data
      if (needsProfile(res.data)) {
        this.enterSetup(res.data)
        return
      }
      wx.reLaunch({ url: '/pages/index/index' })
      return
    }
    if (res.code === 'NOT_AUTHENTICATED' || res.code === 'NO_PROFILE') {
      await api.signOut()
      this.setData({ checking: false })
      return
    }
    this.setData({ checking: false, errorText: res.message })
  },

  async onWechat() {
    if (this.data.busy) return
    this.setData({ busy: 'wechat', errorText: '' })

    const res = await api.signInWechat()
    if (!res.ok) {
      this.setData({ busy: '', errorText: res.message })
      return
    }

    // 登录接口已建档，这里再取一次完整档案（含角色、额度）
    const profileRes = await api.ensureProfile('')
    this.setData({ busy: '' })
    if (!profileRes.ok) {
      this.setData({ errorText: profileRes.message })
      return
    }

    getApp().globalData.profile = profileRes.data

    // 新用户先填昵称头像，老用户直接进主页
    if (needsProfile(profileRes.data)) {
      this.setData({ checking: false })
      this.enterSetup(profileRes.data)
      return
    }
    wx.reLaunch({ url: '/pages/index/index' })
  },

  /** 进入资料补全步骤 */
  enterSetup(profile) {
    const defaultName = profile && /^来宾/.test(profile.nickname || '') ? '' : profile.nickname || ''
    const avatar = (profile && profile.avatar_url) || ''
    this.setData({
      checking: false,
      setupMode: true,
      setupNickname: defaultName,
      setupAvatar: avatar,
      setupPreview: avatar ? resolveUrl(avatar) : '',
      setupInitial: (defaultName || '微').slice(0, 1),
      errorText: '',
    })
  },

  onNicknameInput(event) {
    const value = event.detail.value
    this.setData({
      setupNickname: value,
      setupInitial: (value || '微').slice(0, 1),
    })
  },

  async onChooseAvatar(event) {
    const tmpUrl = event.detail && event.detail.avatarUrl
    if (!tmpUrl) return
    this.setData({ setupPreview: tmpUrl, setupUploading: true })
    wx.showLoading({ title: '上传头像…', mask: true })
    const result = await uploadAvatarFile(tmpUrl)
    wx.hideLoading()
    this.setData({ setupUploading: false })
    if (!result.ok) {
      this.setData({ setupPreview: this.data.setupAvatar ? resolveUrl(this.data.setupAvatar) : '' })
      wx.showToast({ title: result.message, icon: 'none' })
      return
    }
    this.setData({ setupAvatar: result.url, setupPreview: resolveUrl(result.url) })
  },

  async saveSetup() {
    if (this.data.setupSaving || this.data.setupUploading) return
    const nickname = (this.data.setupNickname || '').trim()
    if (!nickname) {
      this.setData({ errorText: '填个昵称吧，主持人叫号时要用' })
      return
    }

    this.setData({ setupSaving: true, errorText: '' })
    const patch = { nickname: nickname }
    if (this.data.setupAvatar) patch.avatar_url = this.data.setupAvatar

    const res = await api.updateMe(patch)
    this.setData({ setupSaving: false })
    if (!res.ok) {
      this.setData({ errorText: res.message || '保存失败，请重试' })
      return
    }

    const app = getApp()
    app.globalData.profile = Object.assign({}, app.globalData.profile || {}, res.data || {})
    wx.reLaunch({ url: '/pages/index/index' })
  },

  skipSetup() {
    wx.reLaunch({ url: '/pages/index/index' })
  },
})
