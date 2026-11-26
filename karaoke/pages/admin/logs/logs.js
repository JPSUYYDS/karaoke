const { api } = require('../../../utils/api')
const { bootstrap, goLogin } = require('../../../utils/session')
const { clockText } = require('../../../utils/format')
const theme = require('../../../utils/theme')

Page({
  data: {
    loading: true,
    themeClass: '',
    errorText: '',
    items: [],
    total: 0,
    page: 1,
    pageSize: 30,
    keyword: '',
    action: '',
    actionKeys: [],
    actionLabels: {},
    loadingMore: false,
    noMore: false,
    tabsBar: [
      { key: 'home', label: '控制台', path: 'pages/admin/home/home' },
      { key: 'songs', label: '曲库', path: 'pages/admin/songs/songs' },
      { key: 'queue', label: '队列', path: 'pages/admin/queue/queue' },
      { key: 'users', label: '用户', path: 'pages/admin/users/users' },
    ],
  },

  onShow() {
    theme.applyTo(this)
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
    // 操作日志仅超级管理员可见
    if (!auth.isSuperAdmin) {
      wx.reLaunch({ url: '/pages/admin/home/home' })
      return
    }

    // 动作清单（下拉筛选用）
    const actRes = await api.listLogActions()
    if (actRes.ok && actRes.data) {
      const actionLabels = actRes.data
      this.setData({
        actionLabels: actionLabels,
        actionKeys: Object.keys(actionLabels),
      })
    }

    const res = await api.listLogs({
      keyword: this.data.keyword,
      action: this.data.action,
      page: 1,
      pageSize: this.data.pageSize,
    })
    if (!res.ok) {
      this.setData({ loading: false, errorText: res.message })
      return
    }
    this.renderLogs(res.data)
  },

  async loadMore() {
    if (this.data.loadingMore || this.data.noMore || this.data.loading) return
    const next = this.data.page + 1
    this.setData({ loadingMore: true })
    const res = await api.listLogs({
      keyword: this.data.keyword,
      action: this.data.action,
      page: next,
      pageSize: this.data.pageSize,
    })
    this.setData({ loadingMore: false })
    if (!res.ok) return
    const data = res.data || {}
    const appended = data.items || []
    this.setData({
      page: next,
      items: this.data.items.concat(appended.map((i) => decorate(i))),
      noMore: appended.length < this.data.pageSize,
    })
  },

  renderLogs(data) {
    const d = data || {}
    const items = (d.items || []).map(decorate)
    this.setData({
      loading: false,
      errorText: '',
      total: d.total || 0,
      items: items,
      page: d.page || 1,
      noMore: items.length < this.data.pageSize,
    })
  },

  onKeyword(event) {
    this.setData({ keyword: event.detail.value })
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.load(true)
    }, 320)
  },

  onClearKeyword() {
    this.setData({ keyword: '' })
    this.load(true)
  },

  onFilter(event) {
    const action = event.currentTarget.dataset.action
    this.setData({ action: action === this.data.action ? '' : action })
    this.load(true)
  },
})

// 每行日志的展示字段
function decorate(item) {
  return {
    id: item.id,
    actorName: item.actorName || '系统',
    actionLabel: item.actionLabel || item.action,
    target: item.target || '',
    detail: item.detail || '',
    timeText: clockText(item.createdAt),
  }
}
