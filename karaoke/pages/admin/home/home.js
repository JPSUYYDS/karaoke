const { api, resolveUrl } = require('../../../utils/api')
const { bootstrap, goLogin } = require('../../../utils/session')
const { dateText } = require('../../../utils/format')
const { showModal } = require('../../../utils/modal')
const theme = require('../../../utils/theme')

Page({
  data: {
    loading: true,
    themeClass: '',
    errorText: '',
    stats: { history: 0, waiting: 0, songs: 0 },
    nowPlaying: null,
    closed: false,
    notice: '',
    nickname: '',
    mySongCount: 0,
    busy: '',
    isSuperAdmin: false,
    // 打赏码
    tipWechatQrcode: '',
    tipPayQrcode: '',
    tipUploading: '',
    // 公告编辑
    noticeEditing: false,
    noticeDraft: '',
    tabsBar: [
      { key: 'home', label: '控制台', path: 'pages/admin/home/home' },
      { key: 'songs', label: '曲库', path: 'pages/admin/songs/songs' },
      { key: 'queue', label: '队列', path: 'pages/admin/queue/queue' },
      { key: 'users', label: '用户', path: 'pages/admin/users/users' },
    ],
  },

  onShow() {
    theme.applyTo(this)
    this.load()
  },

  onPullDownRefresh() {
    this.load().then(function () {
      wx.stopPullDownRefresh()
    })
  },

  async load() {
    this.setData({ loading: true })
    const auth = await bootstrap()
    if (!auth.ok) {
      if (auth.reason === 'anonymous') {
        goLogin()
        return
      }
      this.setData({ loading: false, errorText: auth.message })
      return
    }
    if (!auth.isAdmin) {
      showModal({
        title: '无访问权限',
        content: '当前账号不是超级管理员，无法进入管理台。',
        showCancel: false,
        success() {
          wx.reLaunch({ url: '/pages/index/index' })
        },
      })
      return
    }
    this.nickname = auth.nickname

    const results = await Promise.all([
      api.getQueue(),
      api.getSettings(),
      api.countSongs(),
      api.countAllQueued(),
      api.mySingerProfile(),
    ])

    if (!results[0].ok) {
      this.setData({ loading: false, errorText: results[0].message })
      return
    }

    const queue = results[0].data || []
    const settings = results[1].ok ? results[1].data : null
    const singing = queue.filter(function (item) {
      return item.status === 'singing'
    })[0]
    const waiting = queue.filter(function (item) {
      return item.status === 'waiting'
    })

    this.setData({
      loading: false,
      errorText: '',
      nickname: this.nickname,
      isSuperAdmin: auth.isSuperAdmin === true,
      closed: !!(settings && settings.singing_enabled === false),
      notice: (settings && settings.notice) || '',
      tipWechatQrcode: resolveUrl((settings && settings.tip_wechat_qrcode) || ''),
      tipPayQrcode: resolveUrl((settings && settings.tip_pay_qrcode) || ''),
      mySongCount: (results[4].ok && results[4].data && results[4].data.total) || 0,
      stats: {
        history: results[3].count || 0,
        waiting: waiting.length,
        songs: results[2].count || 0,
      },
      nowPlaying: singing
        ? {
            title: singing.title,
            artist: singing.artist || '未知',
            singer: singing.owner_name || '来宾',
            remark: singing.remark || '',
            since: dateText(singing.started_at),
          }
        : null,
    })
  },

  onAdvance() {
    // 台上无歌且待唱为空时，没有任何可切的歌，禁止操作
    if (!this.data.nowPlaying && this.data.stats.waiting === 0) {
      wx.showToast({ title: '台上无歌，队列也为空', icon: 'none' })
      return
    }
    const page = this
    showModal({
      title: '切换到下一首',
      content: this.data.nowPlaying
        ? (this.data.stats.waiting > 0
            ? '当前这首歌将标记为已唱，队列第一位自动上台。'
            : '这是最后一首，切走后台上将进入无歌状态。')
        : '台上暂无歌曲，队列第一位将上台。',
      confirmText: '切歌',
      confirmColor: '#ff3b5c',
      async success(res) {
        if (!res.confirm) return
        page.setData({ busy: 'advance' })
        const result = await api.advanceQueue()
        page.setData({ busy: '' })
        if (!result.ok) {
          wx.showToast({ title: result.message, icon: 'none' })
          return
        }
        const next = result.data && result.data.next
        wx.showToast({ title: next ? '已切换到《' + next.title + '》' : '队列已空', icon: 'none' })
        page.load()
      },
    })
  },

  async onToggleSinging() {
    const page = this
    // closed=true 表示「已暂停」。切换后要设置的 singing_enabled = 当前 closed（暂停→恢复 true）
    const nextEnabled = this.data.closed
    const ok = await showModal({
      title: nextEnabled ? '恢复点歌' : '暂停点歌',
      content: nextEnabled
        ? '恢复后，用户可正常提交点歌。'
        : '暂停后，用户将无法提交新点歌，已在队列中的歌曲不受影响。',
      confirmText: nextEnabled ? '恢复' : '暂停',
      confirmColor: nextEnabled ? '#576b95' : '#ff3b5c',
    })
    if (!ok) return
    this.setData({ busy: 'toggle' })
    const res = await api.updateSettings({ singing_enabled: nextEnabled })
    this.setData({ busy: '' })
    if (!res.ok) {
      wx.showToast({ title: res.message, icon: 'none' })
      return
    }
    this.setData({ closed: !nextEnabled })
    wx.showToast({ title: nextEnabled ? '已恢复点歌' : '已暂停点歌', icon: 'none' })
    page.load()
  },

  onTogglePay() {
    // 已移除收费点歌，保留空方法避免旧 wxml 引用报错
  },

  onPriceInput(event) {
    // 已移除收费点歌
  },

  onFreeInput(event) {
    // 已移除收费点歌
  },

  async savePaySettings() {
    // 已移除收费点歌
  },

  // ---------- 打赏码上传 ----------

  // 选择并上传打赏码（kind: 'wechat' 个人微信二维码 / 'pay' 收款码）
  async chooseTipQrcode(event) {
    const kind = event.currentTarget.dataset.kind
    const page = this
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: function (res) {
        const file = res.tempFiles && res.tempFiles[0]
        if (!file) return
        page.uploadTipQrcode(kind, file.tempFilePath)
      },
    })
  },

  async uploadTipQrcode(kind, filePath) {
    const page = this
    this.setData({ tipUploading: kind })
    wx.showLoading({ title: '上传中…', mask: true })
    try {
      const b64 = await new Promise(function (resolve, reject) {
        wx.getFileSystemManager().readFile({
          filePath: filePath,
          encoding: 'base64',
          success: function (r) {
            resolve(r.data)
          },
          fail: reject,
        })
      })
      const res = await api.uploadTipQrcode(kind, b64)
      wx.hideLoading()
      if (!res.ok || !res.data || !res.data.url) {
        wx.showToast({ title: res.message || '上传失败', icon: 'none' })
        return
      }
      const url = resolveUrl(res.data.url)
      if (kind === 'pay') {
        page.setData({ tipPayQrcode: url })
      } else {
        page.setData({ tipWechatQrcode: url })
      }
      wx.showToast({ title: '已保存', icon: 'success' })
    } catch (e) {
      wx.hideLoading()
      wx.showToast({ title: '读取图片失败，请重试', icon: 'none' })
    } finally {
      this.setData({ tipUploading: '' })
    }
  },

  // 预览大图
  previewTipQrcode(event) {
    const url = event.currentTarget.dataset.url
    if (!url) return
    wx.previewImage({ urls: [url], current: url })
  },

  goSongs() {
    wx.reLaunch({ url: '/pages/admin/songs/songs' })
  },

  // 我的歌单（会唱曲目）：不是底部 tab，用 navigateTo 保证能返回控制台
  goSingers() {
    wx.navigateTo({ url: '/pages/admin/singers/singers' })
  },

  goLogs() {
    wx.navigateTo({ url: '/pages/admin/logs/logs' })
  },

  // ---------- 公告编辑 ----------

  openNoticeEdit() {
    if (this.data.noticeEditing) {
      this.setData({ noticeEditing: false })
      return
    }
    this.setData({ noticeEditing: true, noticeDraft: this.data.notice || '' })
  },

  onNoticeInput(event) {
    this.setData({ noticeDraft: event.detail.value })
  },

  cancelNoticeEdit() {
    this.setData({ noticeEditing: false })
  },

  async saveNotice() {
    const notice = (this.data.noticeDraft || '').trim()
    if (notice.length > 120) {
      wx.showToast({ title: '公告最多 120 字', icon: 'none' })
      return
    }
    this.setData({ busy: 'notice' })
    const res = await api.updateSettings({ notice: notice })
    this.setData({ busy: '' })
    if (!res.ok) {
      wx.showToast({ title: res.message, icon: 'none' })
      return
    }
    this.setData({ noticeEditing: false, notice: notice })
    wx.showToast({ title: '公告已更新', icon: 'success' })
  },

  goQueue() {
    wx.reLaunch({ url: '/pages/admin/queue/queue' })
  },

  goHistory() {
    wx.navigateTo({ url: '/pages/admin/history/history' })
  },

  goUsers() {
    wx.reLaunch({ url: '/pages/admin/users/users' })
  },

  goUserView() {
    wx.reLaunch({ url: '/pages/index/index' })
  },
})
