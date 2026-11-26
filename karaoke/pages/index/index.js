const { api } = require('../../utils/api')
const { bootstrap, goLogin } = require('../../utils/session')
const { decorateSongs, clockText } = require('../../utils/format')
const { showModal } = require('../../utils/modal')
const singerUtil = require('../../utils/singer')
const theme = require('../../utils/theme')

function isToday(iso) {
  if (!iso) return false
  const date = new Date(iso)
  if (isNaN(date.getTime())) return false
  const now = new Date()
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  )
}

Page({
  data: {
    loading: true,
    themeClass: '',
    errorText: '',
    keyword: '',
    categories: ['全部', '流行', '经典', '摇滚', '民谣', '合唱'],
    activeCategory: '全部',
    songs: [],
    onlineSongs: [],
    searching: false,
    manualMode: false,
    manualTitle: '',
    manualArtist: '',
    notice: '欢迎光临，今晚的舞台属于你',
    noticeLen: 13,
    remaining: 0,
    quota: 0,
    unlimited: false,
    quotaLabel: '今日余量',
    isAdmin: false,
    nickname: '',
    // 指定歌手
    singers: [],
    singerId: '',
    singerName: '',
    nowPlaying: null,
    waitingCount: 0,
    tabs: [
      { key: 'songs', label: '点歌台', path: 'pages/index/index' },
      { key: 'queue', label: '大厅队列', path: 'pages/queue/queue' },
      { key: 'mine', label: '我的', path: 'pages/mine/mine' },
    ],
  },

  onShow() {
    theme.applyTo(this)
    this.loadAll()
  },

  onPullDownRefresh() {
    this.loadAll().then(() => wx.stopPullDownRefresh())
  },

  async loadAll() {
    this.setData({ loading: true, errorText: '' })
    const auth = await bootstrap()
    if (!auth.ok) {
      if (auth.reason === 'anonymous') {
        goLogin()
        return
      }
      this.setData({ loading: false, errorText: auth.message || '加载失败' })
      return
    }
    this.uid = auth.uid
    this.setData({
      isAdmin: auth.isAdmin,
      nickname: auth.nickname,
      quota: auth.profile.daily_quota || 0,
    })
    await Promise.all([this.loadSongs(), this.loadRuntime(), this.loadSingers()])
    this.setData({ loading: false })
  },

  // 歌手列表 + 恢复上次的选择（歌曲详情页可能改过，回到这里要同步）
  async loadSingers() {
    const res = await singerUtil.loadSingers()
    if (!res.ok) return
    const selected = res.selected
    this.setData({
      singers: res.singers,
      singerId: selected ? selected.ownerId : '',
      singerName: selected ? selected.nickname : '',
    })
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
    })
    if (detail.ownerId) {
      const name = (detail.singer && detail.singer.nickname) || '这位歌手'
      wx.showToast({ title: '已指定 ' + name + ' 演唱', icon: 'none' })
    }
  },

  async loadSongs() {
    const res = await api.listSongs({
      keyword: this.data.keyword,
      category: this.data.activeCategory,
    })
    if (!res.ok) {
      this.setData({ errorText: res.message })
      return
    }
    const localSongs = decorateSongs(res.data)

    // 有搜索词时，同时查在线曲库（本地库歌少，靠在线库补足）
    let onlineSongs = []
    if (this.data.keyword && this.data.keyword.trim()) {
      const online = await api.searchOnline(this.data.keyword.trim(), 30)
      if (online.ok) {
        onlineSongs = online.data
          .filter(function (s) {
            // 去重：本地已有同名的不再展示
            return !localSongs.some(function (l) {
              return l.title === s.title && l.artist === s.artist
            })
          })
          .map(function (s) {
            return {
              id: 'online:' + s.source_id,
              title: s.title,
              artist: s.artist || '未知',
              duration: s.duration || 240,
              durationText: '',
              coverColor: '',
              initial: (s.title || '歌')[0],
              isOnline: true,
              source_id: s.source_id,
            }
          })
      }
    }

    this.setData({ songs: localSongs, onlineSongs: onlineSongs })
  },

  // 点在线歌曲：先把在线歌名落成一条可点的队列项（走手动点歌接口）
  async pickOnline(event) {
    const id = event.currentTarget.dataset.id
    const item = this.data.onlineSongs.find(function (s) {
      return s.id === id
    })
    if (!item) return
    // 把网易云歌曲 id 一起带上，队列里点开歌词时可直接命中，不用再搜一次
    this.pickByName(item.title, item.artist, item.source_id)
  },

  // 通用：按歌名+歌手点歌（手动点歌接口）
  async pickByName(title, artist, sourceId) {
    const res = await this.manualEnqueueWithSinger(title, artist, sourceId)
    if (!res) return
    await this.handleEnqueueResult(res)
  },

  /**
   * 手动点歌 + 指定歌手。
   * 选中的歌手歌单里没有这首时先弹窗问一句，用户确认才带 force 重提；
   * 万一前端没查到（网络抖动），服务端也会返回 SINGER_NOT_READY，这里再补一次确认。
   * 返回 null 表示用户放弃。
   */
  async manualEnqueueWithSinger(title, artist, sourceId) {
    const gate = await singerUtil.confirmIfUnknown({ title: title, artist: artist, sourceId: sourceId })
    if (!gate.ok) return null

    let res = await api.manualEnqueue(title, artist, sourceId, '', gate)

    if (!res.ok && res.code === 'SINGER_NOT_READY' && !gate.force) {
      const go = await singerUtil.askAnyway(title)
      if (!go) return null
      return api.manualEnqueue(title, artist, sourceId, '', { singerId: gate.singerId, force: true })
    }
    if (!res.ok && res.code === 'SINGER_NOT_FOUND') {
      singerUtil.clearSelected()
      this.setData({ singerId: '', singerName: '' })
    }
    return res
  },

  /**
   * 统一处理点歌结果：纯免费模式，直接提示已入队
   */
  async handleEnqueueResult(res) {
    if (!res.ok) {
      wx.showToast({ title: res.message || '点歌失败', icon: 'none' })
      return false
    }

    wx.showToast({ title: '已加入队列', icon: 'success' })
    this.loadRuntime()
    return true
  },

  // 打开手动点歌面板
  openManual() {
    this.setData({ manualMode: true, manualTitle: this.data.keyword || '' })
  },

  closeManual() {
    this.setData({ manualMode: false })
  },

  onManualTitle(event) {
    this.setData({ manualTitle: event.detail.value })
  },

  onManualArtist(event) {
    this.setData({ manualArtist: event.detail.value })
  },

  async submitManual() {
    const title = (this.data.manualTitle || '').trim()
    if (!title) {
      wx.showToast({ title: '请输入歌名', icon: 'none' })
      return
    }
    const res = await this.manualEnqueueWithSinger(title, this.data.manualArtist || '', '')
    if (!res) return
    this.setData({ manualMode: false, manualArtist: '' })
    await this.handleEnqueueResult(res)
  },

  async loadRuntime() {
    const results = await Promise.all([api.getSettings(), api.getQueue(), api.getQuota()])
    const settings = results[0].ok ? results[0].data : null
    const queue = results[1].ok ? results[1].data || [] : []
    const quota = results[2].ok ? results[2].data : null

    const singing = queue.filter(function (item) {
      return item.status === 'singing'
    })[0]
    const waiting = queue.filter(function (item) {
      return item.status === 'waiting'
    })

    // 纯免费模式：剩余 = 每日额度 - 已用；管理员不限
    const unlimited = !!(quota ? quota.unlimited : false) || this.data.isAdmin
    const remaining = unlimited
      ? -1
      : quota
        ? Math.max(0, quota.dailyQuota - quota.usedToday)
        : this.data.remaining

    const noticeText = (settings && settings.notice) || this.data.notice

    this.setData({
      notice: noticeText,
      noticeLen: noticeText.length,
      unlimited,
      remaining: remaining,
      quotaLabel: unlimited ? '不限次数' : '今日余量',
      waitingCount: waiting.length,
      nowPlaying: singing
        ? {
            title: singing.title,
            artist: singing.artist || '未知',
            singer: singing.owner_name || '来宾',
            since: clockText(singing.started_at),
          }
        : null,
    })
  },

  onKeyword(event) {
    const keyword = event.detail.value
    this.setData({ keyword: keyword })
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.loadSongs()
    }, 320)
  },

  onClearKeyword() {
    this.setData({ keyword: '' })
    this.loadSongs()
  },

  onCategory(event) {
    const category = event.currentTarget.dataset.category
    if (category === this.data.activeCategory) return
    this.setData({ activeCategory: category })
    this.loadSongs()
  },

  goSong(event) {
    const id = event.currentTarget.dataset.id
    wx.navigateTo({ url: '/pages/song/song?id=' + id })
  },

  goQueue() {
    wx.reLaunch({ url: '/pages/queue/queue' })
  },

  goAdmin() {
    wx.reLaunch({ url: '/pages/admin/home/home' })
  },
})
