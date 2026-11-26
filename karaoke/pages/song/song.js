const { api } = require('../../utils/api')
const { bootstrap, goLogin } = require('../../utils/session')
const { durationText } = require('../../utils/format')
const { showModal } = require('../../utils/modal')
const singerUtil = require('../../utils/singer')
const theme = require('../../utils/theme')

Page({
  data: {
    loading: true,
    themeClass: '',
    errorText: '',
    song: null,
    remark: '',
    remaining: 0,
    submitting: false,
    closed: false,
    // 指定歌手
    singers: [],
    singerId: '',
    singerName: '',
    singerKnown: true,
    singerNote: '',
  },

  onLoad(options) {
    this.songId = options && options.id ? options.id : ''
  },

  onShow() {
    theme.applyTo(this)
    this.load()
  },

  async load() {
    const auth = await bootstrap()
    if (!auth.ok) {
      if (auth.reason === 'anonymous') {
        goLogin()
        return
      }
      this.setData({ loading: false, errorText: auth.message })
      return
    }
    this.uid = auth.uid

    const results = await Promise.all([
      api.getSong(this.songId),
      api.getQuota(),
      api.getSettings(),
      api.myItems(auth.uid),
    ])
    const songRes = results[0]
    if (!songRes.ok || !songRes.data) {
      this.setData({ loading: false, errorText: songRes.ok ? '这首歌已经不在曲库里了' : songRes.message })
      return
    }

    const quota = results[1].ok ? results[1].data : null
    const settings = results[2].ok ? results[2].data : null
    const song = songRes.data

    // 纯免费模式：剩余次数 = 每日额度 - 已用（管理员不限）
    const unlimited = !!(quota ? quota.unlimited : false) || !!(auth && auth.isAdmin)
    const remaining = unlimited
      ? -1
      : quota
        ? Math.max(0, quota.dailyQuota - quota.usedToday)
        : Math.max(0, (auth && auth.profile ? auth.profile.daily_quota : 0) || 0)

    this.setData({
      loading: false,
      unlimited,
      remaining,
      song: {
        id: song.id,
        title: song.title,
        artist: song.artist || '未知',
        category: song.category || '其他',
        durationText: durationText(song.duration),
        playCount: song.play_count || 0,
        initial: (song.title || '♪').slice(0, 1),
      },
      closed: !!(settings && settings.singing_enabled === false),
    })

    this.loadSingers()
  },

  // ---------- 指定歌手 ----------

  async loadSingers() {
    const res = await singerUtil.loadSingers()
    if (!res.ok) return
    const selected = res.selected
    this.setData({
      singers: res.singers,
      singerId: selected ? selected.ownerId : '',
      singerName: selected ? selected.nickname : '',
    })
    this.checkSongSinger()
  },

  onSingerChange(event) {
    const detail = event.detail || {}
    if (detail.ownerId && detail.singer) {
      singerUtil.setSelected(detail.singer)
    } else {
      singerUtil.clearSelected()
    }
    this.setData({
      singerId: detail.ownerId || '',
      singerName: (detail.singer && detail.singer.nickname) || '',
      singerKnown: true,
      singerNote: '',
    })
    this.checkSongSinger()
  },

  // 选中歌手后问一下：这位歌手会不会这首歌（真正判定在点歌接口里）
  async checkSongSinger() {
    const song = this.data.song
    const selected = singerUtil.getSelected()
    if (!song || !selected) {
      this.setData({ singerKnown: true, singerNote: '' })
      return
    }
    const res = await api.checkSinger(selected.ownerId, {
      songId: song.id,
      title: song.title,
      artist: song.artist,
    })
    if (!res.ok) {
      // 查不到就先按「会唱」处理，提交时服务端还会再判一次
      this.setData({ singerKnown: true, singerNote: '' })
      return
    }
    const known = !!(res.data && res.data.known)
    this.setData({
      singerKnown: known,
      singerNote: known
        ? selected.nickname + ' 的歌单里有这首，放心点'
        : selected.nickname + ' 的歌单还没收录这首，仍可以点，现场可能会换人唱',
    })
  },

  onRemark(event) {
    // textarea 的 maxlength 在部分基础库对中文/粘贴不生效，这里再硬截断一道，
    // 避免出现「63/60」这种超限还能继续输入的情况
    const value = String(event.detail.value || '').slice(0, 60)
    this.setData({ remark: value })
  },

  async onSubmit() {
    if (this.data.submitting || !this.data.song) return
    if (this.data.closed) return
    if (!this.data.unlimited && this.data.remaining <= 0) {
      wx.showToast({ title: '今日点歌次数已用完', icon: 'none' })
      return
    }

    // 指定了歌手但歌单没收录：先问「是否继续点歌」
    const selected = singerUtil.getSelected()
    let gate = { singerId: '', force: false }
    if (selected) {
      if (!this.data.singerKnown) {
        const go = await singerUtil.askAnyway(this.data.song.title, selected.nickname)
        if (!go) return
      }
      gate = { singerId: selected.ownerId, force: !this.data.singerKnown }
    }

    this.setData({ submitting: true })
    let res = await api.enqueue(this.data.song.id, this.data.remark, gate)

    // 前端没查到、服务端判定没收录：再确认一次
    if (!res.ok && res.code === 'SINGER_NOT_READY' && !gate.force) {
      const go = await singerUtil.askAnyway(this.data.song.title)
      if (!go) {
        this.setData({ submitting: false })
        return
      }
      res = await api.enqueue(this.data.song.id, this.data.remark, {
        singerId: gate.singerId,
        force: true,
      })
    }
    if (!res.ok && res.code === 'SINGER_NOT_FOUND') {
      singerUtil.clearSelected()
      this.setData({ singerId: '', singerName: '', singerKnown: true, singerNote: '' })
    }

    if (!res.ok) {
      this.setData({ submitting: false })
      showModal({ title: '点歌未成功', content: res.message, showCancel: false })
      return
    }

    this.setData({ submitting: false })
    const position = res.data && res.data.position ? res.data.position : 0
    wx.showToast({ title: position ? '已排队，第 ' + position + ' 位' : '点歌成功', icon: 'none' })
    setTimeout(function () {
      wx.reLaunch({ url: '/pages/queue/queue' })
    }, 700)
  },

  goBack() {
    wx.navigateBack({ delta: 1 })
  },
})

