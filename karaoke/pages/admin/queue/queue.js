const { api } = require('../../../utils/api')
const { bootstrap, goLogin } = require('../../../utils/session')
const { relativeText, dateText } = require('../../../utils/format')
const { showModal } = require('../../../utils/modal')
const theme = require('../../../utils/theme')

Page({
  data: {
    loading: true,
    themeClass: '',
    errorText: '',
    nowPlaying: null,
    waiting: [],
    closed: false,
    busy: '',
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
      wx.reLaunch({ url: '/pages/index/index' })
      return
    }

    const results = await Promise.all([api.getQueue(), api.getSettings()])
    if (!results[0].ok) {
      this.setData({ loading: false, errorText: results[0].message })
      return
    }

    const queue = results[0].data || []
    const settings = results[1].ok ? results[1].data : null
    const singing = queue.filter(function (item) {
      return item.status === 'singing'
    })[0]

    this.setData({
      loading: false,
      errorText: '',
      closed: !!(settings && settings.singing_enabled === false),
      nowPlaying: singing
        ? {
            id: singing.id,
            title: singing.title,
            artist: singing.artist || '未知',
            singer: singing.owner_name || '来宾',
            singerName: singing.singer_id ? singing.singer_name || '指定歌手' : '',
            remark: singing.remark || '',
            since: dateText(singing.started_at),
          }
        : null,
      waiting: queue
        .filter(function (item) {
          return item.status === 'waiting'
        })
        .map(function (item, index) {
          const title = item.title || ''
          const singerName = item.singer_id ? item.singer_name || '指定歌手' : ''
          const artist = item.artist || '未知'
          const singer = item.owner_name || '来宾'
          const sub = (singerName ? singerName + ' 演唱 · ' : '') + artist + ' · ' + singer
          const waitText = relativeText(item.created_at) + '（' + dateText(item.created_at) + '）'
          return {
            id: item.id,
            order: index + 1,
            title: title,
            titleScroll: title.length > 10,
            artist: artist,
            singer: singer,
            sub: sub,
            subScroll: sub.length > 22,
            remark: item.remark || '',
            waitText: waitText,
            pinned: (item.priority || 0) > 0,
            singerName: singerName,
            singerMissing: item.singer_missing === true,
          }
        }),
    })
  },

  onAdvance() {
    // 台上无歌且待唱为空时，没有任何可切的歌，禁止操作
    if (!this.data.nowPlaying && this.data.waiting.length === 0) {
      wx.showToast({ title: '台上无歌，队列也为空', icon: 'none' })
      return
    }
    const page = this
    showModal({
      title: '切到下一首',
      content: this.data.nowPlaying
        ? (this.data.waiting.length > 0
            ? '当前歌曲标记为已唱，队列第一位上台。'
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
        wx.showToast({ title: next ? '已上台：' + next.title : '队列已空', icon: 'none' })
        page.load()
      },
    })
  },

  async onPin(event) {
    const id = event.currentTarget.dataset.id
    const res = await api.pinItem(id)
    if (!res.ok) {
      wx.showToast({ title: res.message, icon: 'none' })
      return
    }
    wx.showToast({ title: '已置顶', icon: 'none' })
    this.load()
  },

  onRemove(event) {
    const id = event.currentTarget.dataset.id
    const title = event.currentTarget.dataset.title
    const page = this
    showModal({
      title: '移出队列',
      content: '将删除《' + title + '》，点歌人的次数不会退回。',
      confirmText: '移除',
      confirmColor: '#ff3b5c',
      async success(res) {
        if (!res.confirm) return
        const result = await api.removeItem(id)
        if (!result.ok) {
          wx.showToast({ title: result.message, icon: 'none' })
          return
        }
        if (!result.data || result.data.length === 0) {
          wx.showToast({ title: '这条记录已不存在', icon: 'none' })
        } else {
          wx.showToast({ title: '已移除', icon: 'none' })
        }
        page.load()
      },
    })
  },

  async onToggleSinging() {
    // closed=true 表示已暂停，此时点击应恢复(singing_enabled=true)；反之应暂停(false)
    const nextEnabled = this.data.closed
    this.setData({ busy: 'toggle' })
    const res = await api.updateSettings({ singing_enabled: nextEnabled })
    this.setData({ busy: '' })
    if (!res.ok) {
      wx.showToast({ title: res.message, icon: 'none' })
      return
    }
    this.setData({ closed: !nextEnabled })
    wx.showToast({ title: nextEnabled ? '已恢复点歌' : '已暂停点歌', icon: 'none' })
    this.load()
  },

  onClear() {
    const page = this
    showModal({
      title: '清空待唱队列',
      content: '将删除当前全部 ' + this.data.waiting.length + ' 条待唱记录，操作不可撤销。当前正在唱的歌曲不受影响。',
      confirmText: '清空',
      confirmColor: '#ff3b5c',
      async success(res) {
        if (!res.confirm) return
        page.setData({ busy: 'clear' })
        const result = await api.clearQueue()
        page.setData({ busy: '' })
        if (!result.ok) {
          wx.showToast({ title: result.message, icon: 'none' })
          return
        }
        wx.showToast({ title: '队列已清空', icon: 'none' })
        page.load()
      },
    })
  },
})
