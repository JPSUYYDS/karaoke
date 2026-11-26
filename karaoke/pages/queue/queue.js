const { api } = require('../../utils/api')
const { bootstrap, goLogin } = require('../../utils/session')
const { relativeText, clockText, dateText } = require('../../utils/format')
const { showModal } = require('../../utils/modal')
const theme = require('../../utils/theme')

Page({
  data: {
    loading: true,
    themeClass: '',
    errorText: '',
    nowPlaying: null,
    waiting: [],
    myId: '',
    closed: false,
    notice: '',
    updatedAt: '',
    // 留言展开
    remarkExpanded: false,
    // 歌词浮层
    lyricVisible: false,
    lyricTitle: '',
    lyricArtist: '',
    lyricSourceId: '',
    lyricStartedAt: '',
    lyricLines: [],
    lyricActive: 0,
    lyricScrollTo: '',
    lyricLoading: false,
    lyricError: '',
    tabs: [
      { key: 'songs', label: '点歌台', path: 'pages/index/index' },
      { key: 'queue', label: '大厅队列', path: 'pages/queue/queue' },
      { key: 'mine', label: '我的', path: 'pages/mine/mine' },
    ],
  },

  onShow() {
    theme.applyTo(this)
    this.load()
    this.startTimer()
  },

  onHide() {
    this.stopTimer()
    this.closeLyric()
  },

  onUnload() {
    this.stopTimer()
    this.closeLyric()
  },

  onPullDownRefresh() {
    this.load().then(function () {
      wx.stopPullDownRefresh()
    })
  },

  startTimer() {
    this.stopTimer()
    this.timer = setInterval(() => {
      this.load(true)
    }, 20000)
  },

  stopTimer() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  },

  async load(silent) {
    if (!silent) this.setData({ loading: true })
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

    const results = await Promise.all([api.getQueue(), api.getSettings()])
    if (!results[0].ok) {
      this.setData({ loading: false, errorText: results[0].message })
      return
    }

    const queue = results[0].data || []
    const settings = results[1].ok ? results[1].data : null
    const uid = auth.uid

    const singing = queue.filter(function (item) {
      return item.status === 'singing'
    })[0]

    const waiting = queue
      .filter(function (item) {
        return item.status === 'waiting'
      })
      .map(function (item, index) {
        return {
          id: item.id,
          order: index + 1,
          title: item.title,
          artist: item.artist || '未知',
          singer: item.owner_name || '来宾',
          remark: item.remark || '',
          waitText: relativeText(item.created_at),
          paid: Number(item.paid_fen) > 0,
          isMine: item.owner_id === uid,
          singerName: item.singer_id ? item.singer_name || '指定歌手' : '',
        }
      })

    this.setData({
      loading: false,
      errorText: '',
      myId: uid,
      waiting: waiting,
      closed: !!(settings && settings.singing_enabled === false),
      notice: (settings && settings.notice) || '',
      updatedAt: clockText(new Date().toISOString()),
      nowPlaying: singing
        ? {
            id: singing.id,
            title: singing.title,
            artist: singing.artist || '未知',
            singer: singing.owner_name || '来宾',
            singerName: singing.singer_id ? singing.singer_name || '指定歌手' : '',
            remark: singing.remark || '',
            since: dateText(singing.started_at),
            startedAt: singing.started_at || '',
            sourceId: singing.source_id || '',
          }
        : null,
    })

    this.syncLyricWith(singing)
  },

  // 台上换歌时，若歌词浮层开着就跟着换
  syncLyricWith(singing) {
    if (!this.data.lyricVisible) return
    if (!singing) {
      this.closeLyric()
      return
    }
    const startedAt = singing.started_at || ''
    const changed =
      singing.title !== this.data.lyricTitle ||
      String(startedAt) !== String(this.data.lyricStartedAt)
    if (!changed) return
    const now = {
      title: singing.title,
      artist: singing.artist || '未知',
      sourceId: singing.source_id || '',
      startedAt: startedAt,
    }
    this.setData({
      lyricTitle: now.title,
      lyricArtist: now.artist,
      lyricSourceId: now.sourceId,
      lyricStartedAt: String(startedAt),
      lyricLines: [],
      lyricActive: 0,
      lyricScrollTo: '',
      lyricLoading: true,
      lyricError: '',
    })
    this.loadLyric(now)
  },

  // ---------- 歌词 ----------

  openLyric() {
    const now = this.data.nowPlaying
    if (!now) return
    this.setData({
      lyricVisible: true,
      lyricTitle: now.title,
      lyricArtist: now.artist,
      lyricSourceId: now.sourceId || '',
      lyricStartedAt: String(now.startedAt || ''),
      lyricLines: [],
      lyricActive: 0,
      lyricScrollTo: '',
      lyricLoading: true,
      lyricError: '',
    })
    this.loadLyric(now)
    this.startLyricTick()
  },

  closeLyric() {
    this.stopLyricTick()
    if (!this.data.lyricVisible) return
    this.setData({ lyricVisible: false })
  },

  // 浮层内部点击不穿透到遮罩
  noop() {},

  // 展开 / 收起超长留言
  toggleRemark() {
    if (!this.data.nowPlaying || !this.data.nowPlaying.remark) return
    this.setData({ remarkExpanded: !this.data.remarkExpanded })
  },

  async loadLyric(now) {
    const res = await api.getLyrics({
      title: now.title,
      artist: now.artist,
      id: now.sourceId || '',
    })
    if (!this.data.lyricVisible) return
    if (!res.ok) {
      this.setData({ lyricLoading: false, lyricError: res.message || '歌词加载失败' })
      return
    }
    const lines = (res.data && res.data.lines) || []
    this.setData({ lyricLoading: false, lyricLines: lines, lyricError: '' })
    this.updateActiveLine(true)
  },

  startLyricTick() {
    this.stopLyricTick()
    this.lyricTimer = setInterval(() => {
      this.updateActiveLine(false)
    }, 500)
  },

  stopLyricTick() {
    if (this.lyricTimer) {
      clearInterval(this.lyricTimer)
      this.lyricTimer = null
    }
  },

  // 现场没有接入音频播放，用「开始演唱时间」推算进度，滚动到当前这句
  updateActiveLine(force) {
    const lines = this.data.lyricLines
    if (!lines.length) return
    const base = this.data.lyricStartedAt ? Date.parse(this.data.lyricStartedAt) : 0
    let index = 0
    if (base) {
      const elapsed = (Date.now() - base) / 1000
      let lo = 0
      let hi = lines.length - 1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (lines[mid].t <= elapsed) {
          index = mid
          lo = mid + 1
        } else {
          hi = mid - 1
        }
      }
    } else if (!force) {
      // 没有开始时间就不自动推进
      return
    }
    if (!force && index === this.data.lyricActive) return
    // scroll-into-view 会把目标行顶到顶部，往上留两行，让当前句停在中间偏上
    const target = Math.min(Math.max(0, index - 2), lines.length - 1)
    this.setData({ lyricActive: index, lyricScrollTo: 'ly-' + target })
  },

  onCancel(event) {
    const id = event.currentTarget.dataset.id
    const title = event.currentTarget.dataset.title
    const paid = event.currentTarget.dataset.paid === '1' || event.currentTarget.dataset.paid === true
    const page = this
    showModal({
      title: '取消点歌',
      content:
        '确定取消《' + title + '》吗？' + (paid ? '这首歌已付费，取消后费用不退。' : '取消后今日次数不会退回。'),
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
        if (!result.data || result.data.length === 0) {
          wx.showToast({ title: '这首歌已经开始播放了', icon: 'none' })
        } else {
          wx.showToast({ title: '已取消', icon: 'none' })
        }
        page.load(true)
      },
    })
  },

  goSongs() {
    wx.reLaunch({ url: '/pages/index/index' })
  },
})
