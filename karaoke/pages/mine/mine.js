const { api, resolveUrl } = require('../../utils/api')
const { BASE_URL } = require('../../utils/config')
const { bootstrap, goLogin } = require('../../utils/session')
const { dateText } = require('../../utils/format')
const { showModal } = require('../../utils/modal')
const theme = require('../../utils/theme')

const TABS = [
  { key: 'waiting', label: '待唱' },
  { key: 'done', label: '已唱' },
  { key: 'cancelled', label: '已取消' },
]

// base64 长度上限：服务端限制原图 1MB，base64 后约 1.37MB，这里留点余量
const MAX_B64_LEN = 1200 * 1000

// 读本地文件为 base64
function readBase64(filePath) {
  return new Promise(function (resolve, reject) {
    wx.getFileSystemManager().readFile({
      filePath: filePath,
      encoding: 'base64',
      success: function (res) {
        resolve(res.data)
      },
      fail: reject,
    })
  })
}

// 压缩图片（微信头像原图常常好几 MB，直接传会被拦）
function compressImage(filePath) {
  return new Promise(function (resolve, reject) {
    wx.compressImage({
      src: filePath,
      quality: 70,
      success: function (res) {
        resolve(res.tempFilePath)
      },
      fail: reject,
    })
  })
}

Page({
  data: {
    loading: true,
    errorText: '',
    nickname: '',
    initial: '',
    isAdmin: false,
    remaining: 0,
    quota: 0,
    totalCount: 0,
    // 打赏码
    tipWechatQrcode: '',
    tipPayQrcode: '',
    tab: 'waiting',
    tabs: TABS,
    items: [],
    allItems: [],
    themeClass: '',
    themeKey: 'dark',
    currentThemeLabel: '夜幕红',
    themes: theme.THEMES,
    avatarUrl: '',
    editMode: false,
    editNickname: '',
    editAvatarUrl: '',
    // 头像是否已成功传到服务器（防止把本地临时路径存进库）
    editAvatarUploaded: false,
    avatarUploading: false,
    saving: false,
    tabsBar: [
      { key: 'songs', label: '点歌台', path: 'pages/index/index' },
      { key: 'queue', label: '大厅队列', path: 'pages/queue/queue' },
      { key: 'mine', label: '我的', path: 'pages/mine/mine' },
    ],
  },

  onShow() {
    const t = theme.applyTo(this)
    this.setData({ themeKey: t.key, currentThemeLabel: t.label })
    this.load()
  },

  onTheme(event) {
    const key = event.currentTarget.dataset.key
    const t = theme.switchTheme(key)
    this.setData({ themeKey: t.key, currentThemeLabel: t.label, themeClass: t.className })
    getApp().globalData.themeClass = t.className
    wx.showToast({ title: '已切换「' + t.label + '」', icon: 'none' })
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

    const results = await Promise.all([api.myItems(auth.uid), api.getQuota(), api.getSettings()])
    const res = results[0]
    if (!res.ok) {
      this.setData({ loading: false, errorText: res.message })
      return
    }
    const quotaInfo = results[1].ok ? results[1].data : null
    const settings = results[2].ok ? results[2].data : null

    const rows = res.data || []
    const nickname = auth.nickname || '来宾'

    // 纯免费模式：余量 = 每日额度剩余
    const quota = quotaInfo ? quotaInfo.dailyQuota : auth.profile.daily_quota || 0
    const remaining = quotaInfo
      ? Math.max(0, quotaInfo.dailyQuota - quotaInfo.usedToday)
      : quota

    const decorated = rows.map(function (item) {
      let stateText = '排队中'
      let stateClass = 'pill-gold'
      if (item.status === 'singing') {
        stateText = '正在唱'
        stateClass = 'pill-red'
      } else if (item.status === 'done') {
        stateText = '已唱完'
        stateClass = 'pill-gray'
      } else if (item.status === 'cancelled') {
        stateText = '已取消'
        stateClass = 'pill-gray'
      }
      return {
        id: item.id,
        title: item.title,
        artist: item.artist || '未知',
        singerName: item.singer_id ? item.singer_name || '指定歌手' : '',
        remark: item.remark || '',
        status: item.status,
        stateText: stateText,
        stateClass: stateClass,
        timeText: dateText(item.created_at),
        songId: item.song_id || '',
        sourceId: item.source_id || '',
        createdAt: item.created_at,
      }
    })

    this.setData({
      loading: false,
      errorText: '',
      nickname: nickname,
      initial: nickname.slice(0, 1),
      avatarUrl: resolveUrl(auth.profile.avatar_url),
      isAdmin: auth.isAdmin,
      quota: quota,
      remaining: remaining,
      tipWechatQrcode: resolveUrl((settings && settings.tip_wechat_qrcode) || ''),
      tipPayQrcode: resolveUrl((settings && settings.tip_pay_qrcode) || ''),
      totalCount: rows.filter(function (item) {
        return item.status === 'done'
      }).length,
      allItems: decorated,
      items: this.filterBy(this.data.tab, decorated),
    })
  },

  filterBy(tab, rows) {
    const list = rows || this.data.allItems || []
    if (tab === 'waiting') {
      // 待唱：按「先点的排前面」——后端 /queue/mine 是 created_at DESC，
      // 这里对 waiting/singing 反转成时间升序，singing 永远排最前
      return list
        .filter(function (item) {
          return item.status === 'waiting' || item.status === 'singing'
        })
        .sort(function (a, b) {
          if (a.status === 'singing' && b.status !== 'singing') return -1
          if (b.status === 'singing' && a.status !== 'singing') return 1
          const ta = Date.parse(a.createdAt) || 0
          const tb = Date.parse(b.createdAt) || 0
          return ta - tb
        })
    }
    if (tab === 'done') {
      return list.filter(function (item) {
        return item.status === 'done'
      })
    }
    return list.filter(function (item) {
      return item.status === 'cancelled'
    })
  },

  onTab(event) {
    const tab = event.currentTarget.dataset.tab
    this.setData({ tab: tab, items: this.filterBy(tab) })
  },

  // 点「累计已唱」→ 切到「已唱」标签
  gotoDone() {
    this.setData({ tab: 'done', items: this.filterBy('done') })
  },

  // 待唱列表里取消自己点的歌
  onCancel(event) {
    const id = event.currentTarget.dataset.id
    const title = event.currentTarget.dataset.title
    const page = this
    showModal({
      title: '取消点歌',
      content: '确定取消《' + title + '》吗？取消后今日次数不会退回。',
      confirmText: '取消点歌',
      cancelText: '再想想',
      confirmColor: '#ff3b5c',
      async success(res) {
        if (!res.confirm) return
        const result = await api.cancelItem(id)
        if (!result.ok) {
          wx.showToast({ title: result.message, icon: 'none' })
          return
        }
        wx.showToast({ title: '已取消', icon: 'none' })
        page.load()
      },
    })
  },

  // 已唱 / 已取消 → 再点一遍
  onRequeue(event) {
    const ds = event.currentTarget.dataset
    const title = ds.title
    const songId = ds.songid
    const sourceId = ds.sourceid
    const artist = ds.artist
    const page = this

    showModal({
      title: '再唱一遍',
      content: '把《' + title + '》重新加入待唱队列？',
      confirmText: '再点一次',
      cancelText: '取消',
      confirmColor: '#ff3b5c',
      async success(res) {
        if (!res.confirm) return
        let result
        if (songId) {
          result = await api.enqueue(Number(songId), '')
        } else {
          result = await api.manualEnqueue(title, artist, sourceId || '', '')
        }
        if (!result.ok) {
          wx.showToast({ title: result.message, icon: 'none' })
          return
        }
        wx.showToast({ title: '已重新加入待唱', icon: 'success' })
        page.load()
      },
    })
  },

  openEdit() {
    this.setData({
      editMode: true,
      editNickname: this.data.nickname,
      editAvatarUrl: this.data.avatarUrl,
      editAvatarUploaded: false,
      avatarUploading: false,
    })
  },

  closeEdit() {
    this.setData({ editMode: false })
  },

  onEditNickname(event) {
    this.setData({ editNickname: event.detail.value })
  },

  async onChooseAvatar(event) {
    const tmpUrl = event.detail && event.detail.avatarUrl
    if (!tmpUrl) return
    const page = this
    // 先把临时文件显示出来（本地预览），再异步上传
    this.setData({ editAvatarUrl: tmpUrl, editAvatarUploaded: false, avatarUploading: true })
    wx.showLoading({ title: '上传头像…', mask: true })

    // 失败时回滚预览，避免把本地临时路径当头像存进库
    function fail(msg) {
      wx.hideLoading()
      page.setData({
        editAvatarUrl: page.data.avatarUrl,
        editAvatarUploaded: false,
        avatarUploading: false,
      })
      wx.showToast({ title: msg, icon: 'none' })
    }

    let b64 = ''
    try {
      b64 = await readBase64(tmpUrl)
      if (b64.length > MAX_B64_LEN) {
        // 超限就先压一版再读
        try {
          const small = await compressImage(tmpUrl)
          b64 = await readBase64(small)
        } catch (e) {
          // 压缩失败就按原图试，交给服务端兜底报错
        }
      }
    } catch (e) {
      fail('读取头像失败，请重试')
      return
    }

    if (!b64 || b64.length > MAX_B64_LEN) {
      fail('图片太大了，请换一张')
      return
    }

    const upload = await api.uploadAvatar(b64)
    wx.hideLoading()
    const url = upload && upload.ok && upload.data && upload.data.url
    if (!url) {
      fail((upload && upload.message) || '头像上传失败')
      return
    }
    page.setData({
      editAvatarUrl: resolveUrl(url),
      editAvatarUploaded: true,
      avatarUploading: false,
    })
  },

  async saveProfile() {
    const nickname = (this.data.editNickname || '').trim()
    if (!nickname) {
      wx.showToast({ title: '请输入昵称', icon: 'none' })
      return
    }
    if (this.data.avatarUploading) {
      wx.showToast({ title: '头像还在上传，请稍等', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    const patch = { nickname: nickname }
    // 只有确认传到服务器了，才把头像写进库；把完整 URL 还原成相对路径 /uploads/xxx
    if (this.data.editAvatarUploaded && this.data.editAvatarUrl) {
      patch.avatar_url = String(this.data.editAvatarUrl).replace(BASE_URL, '')
    }
    const res = await api.updateMe(patch)
    this.setData({ saving: false })
    if (!res.ok) {
      wx.showToast({ title: res.message, icon: 'none' })
      return
    }
    // 以服务端返回的档案为准，同时写回 globalData，其他页面读到的也是新昵称
    const profile = res.data || {}
    const savedName = profile.nickname || nickname
    const app = getApp()
    app.globalData.profile = Object.assign({}, app.globalData.profile || {}, profile)
    this.setData({
      editMode: false,
      editNickname: savedName,
      nickname: savedName,
      initial: savedName.slice(0, 1),
      avatarUrl: resolveUrl(profile.avatar_url) || this.data.editAvatarUrl || this.data.avatarUrl,
      editAvatarUploaded: false,
    })
    wx.showToast({ title: '已保存', icon: 'success' })
  },

  goAdmin() {
    wx.reLaunch({ url: '/pages/admin/home/home' })
  },

  // 预览打赏码大图
  previewTipQrcode(event) {
    const url = event.currentTarget.dataset.url
    if (!url) return
    wx.previewImage({ urls: [url], current: url })
  },

  goSongs() {
    wx.reLaunch({ url: '/pages/index/index' })
  },

  onSignOut() {
    const page = this
    showModal({
      title: '退出登录',
      content: '退出后需要重新登录才能点歌',
      confirmText: '退出',
      confirmColor: '#ff3b5c',
      async success(res) {
        if (!res.confirm) return
        await api.signOut()
        getApp().globalData.profile = null
        page.setData({ loading: true })
        goLogin()
      },
    })
  },
})
