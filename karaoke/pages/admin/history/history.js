const { api } = require('../../../utils/api')
const { bootstrap, goLogin } = require('../../../utils/session')
const { clockText, dateText } = require('../../../utils/format')
const theme = require('../../../utils/theme')

const STATUS_MAP = {
  singing: { label: '正在唱', cls: 'pill-red' },
  waiting: { label: '待唱', cls: 'pill-gold' },
  done: { label: '已唱完', cls: 'pill-green' },
  cancelled: { label: '已取消', cls: 'pill-gray' },
}

// 日期 YYYY-MM-DD（本地时区，offset 为相对今天的天数偏移）
function dayStr(offset) {
  const d = new Date()
  d.setDate(d.getDate() + (offset || 0))
  const p = (n) => (n < 10 ? '0' + n : '' + n)
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
}
function todayStr() {
  return dayStr(0)
}
function yesterdayStr() {
  return dayStr(-1)
}

Page({
  data: {
    loading: true,
    loadingMore: false,
    noMore: false,
    themeClass: '',
    errorText: '',
    items: [],
    filteredItems: [],
    total: 0,
    page: 1,
    pageSize: 50,
    filter: 'all',
    // 查询条件
    startDate: '',
    endDate: '',
    user: '',
    song: '',
    today: todayStr(),
    tabsBar: [
      { key: 'home', label: '控制台', path: 'pages/admin/home/home' },
      { key: 'songs', label: '曲库', path: 'pages/admin/songs/songs' },
      { key: 'queue', label: '队列', path: 'pages/admin/queue/queue' },
      { key: 'users', label: '用户', path: 'pages/admin/users/users' },
    ],
  },

  onShow() {
    theme.applyTo(this)
    // 默认查「昨天 ~ 今天」两天
    if (!this.data.startDate && !this.data.endDate) {
      this.setData({ startDate: yesterdayStr(), endDate: todayStr() })
    }
    this.load(true)
  },

  onPullDownRefresh() {
    this.load(true).then(function () {
      wx.stopPullDownRefresh()
    })
  },

  onReachBottom() {
    this.loadMore()
  },

  async load(reset) {
    if (reset) {
      this.setData({ loading: true, page: 1, items: [], noMore: false })
    }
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

    const res = await api.history(this.queryParams(1))
    if (!res.ok) {
      this.setData({ loading: false, errorText: res.message })
      return
    }
    const data = res.data || {}
    const items = (data.items || []).map(decorate)
    this.setData({
      loading: false,
      errorText: '',
      total: data.total || 0,
      items: items,
      filteredItems: applyFilter(items, this.data.filter),
      page: data.page || 1,
      noMore: items.length < this.data.pageSize,
    })
  },

  async loadMore() {
    if (this.data.loadingMore || this.data.noMore || this.data.loading) return
    const next = this.data.page + 1
    this.setData({ loadingMore: true })
    const res = await api.history(this.queryParams(next))
    this.setData({ loadingMore: false })
    if (!res.ok) return
    const data = res.data || {}
    const appended = (data.items || []).map(decorate)
    const items = this.data.items.concat(appended)
    this.setData({
      page: data.page || next,
      items: items,
      filteredItems: applyFilter(items, this.data.filter),
      noMore: appended.length < this.data.pageSize,
    })
  },

  queryParams(page) {
    return {
      startDate: this.data.startDate,
      endDate: this.data.endDate,
      user: this.data.user,
      song: this.data.song,
      page: page,
      pageSize: this.data.pageSize,
    }
  },

  // 状态筛选（本地过滤）
  onFilter(event) {
    const filter = event.currentTarget.dataset.filter
    this.setData({ filter: filter, filteredItems: applyFilter(this.data.items, filter) })
  },

  onStartDate(event) {
    this.setData({ startDate: event.detail.value })
    this.load(true)
  },

  onEndDate(event) {
    this.setData({ endDate: event.detail.value })
    this.load(true)
  },

  clearDate() {
    this.setData({ startDate: '', endDate: '' })
    this.load(true)
  },

  onUserInput(event) {
    this.setData({ user: event.detail.value })
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.load(true), 320)
  },

  onClearUser() {
    this.setData({ user: '' })
    this.load(true)
  },

  onSongInput(event) {
    this.setData({ song: event.detail.value })
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.load(true), 320)
  },

  onClearSong() {
    this.setData({ song: '' })
    this.load(true)
  },
})

function applyFilter(items, filter) {
  if (!filter || filter === 'all') return items
  return items.filter(function (item) {
    return item.status === filter
  })
}

function decorate(item) {
  const status = STATUS_MAP[item.status] || { label: item.status || '未知', cls: 'pill-gray' }
  return {
    id: item.id,
    title: item.title || '未知歌曲',
    artist: item.artist || '未知',
    singer: item.owner_name || '来宾',
    singerName: item.singer_id ? item.singer_name || '指定歌手' : '',
    remark: item.remark || '',
    status: item.status,
    statusLabel: status.label,
    statusCls: status.cls,
    timeText: clockText(item.created_at),
    dateText: dateText(item.created_at),
  }
}
