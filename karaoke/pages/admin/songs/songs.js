const { api } = require('../../../utils/api')
const { bootstrap, goLogin } = require('../../../utils/session')
const { durationText } = require('../../../utils/format')
const { showModal } = require('../../../utils/modal')
const theme = require('../../../utils/theme')

const CATEGORIES = ['流行', '经典', '摇滚', '民谣', '合唱', '其他']

Page({
  data: {
    loading: true,
    themeClass: '',
    errorText: '',
    keyword: '',
    songs: [],
    total: 0,
    online: 0,
    showForm: false,
    saving: false,
    categories: CATEGORIES,
    form: { title: '', artist: '', category: '流行', duration: '240' },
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

    const res = await api.listAllSongs(this.data.keyword)
    if (!res.ok) {
      this.setData({ loading: false, errorText: res.message })
      return
    }
    const rows = res.data || []
    const online = rows.filter(function (song) {
      return song.status === 1
    }).length

    this.setData({
      loading: false,
      errorText: '',
      total: rows.length,
      online: online,
      songs: rows.map(function (song) {
        return {
          id: song.id,
          title: song.title,
          artist: song.artist || '未知',
          category: song.category || '其他',
          duration: song.duration || 0,
          durationText: durationText(song.duration),
          status: song.status,
          online: song.status === 1,
          playCount: song.play_count || 0,
        }
      }),
    })
  },

  onKeyword(event) {
    this.setData({ keyword: event.detail.value })
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.load()
    }, 320)
  },

  async onToggle(event) {
    const id = event.currentTarget.dataset.id
    const online = event.currentTarget.dataset.online
    const res = await api.updateSong(id, { status: online ? 0 : 1 })
    if (!res.ok) {
      wx.showToast({ title: res.message, icon: 'none' })
      return
    }
    wx.showToast({ title: online ? '已下架' : '已上架', icon: 'none' })
    this.load()
  },

  onDelete(event) {
    const id = event.currentTarget.dataset.id
    const title = event.currentTarget.dataset.title
    const page = this
    showModal({
      title: '删除歌曲',
      content: '将从曲库移除《' + title + '》，该操作不可撤销。',
      confirmText: '删除',
      confirmColor: '#ff3b5c',
      async success(res) {
        if (!res.confirm) return
        const result = await api.deleteSong(id)
        if (!result.ok) {
          wx.showToast({ title: result.message, icon: 'none' })
          return
        }
        wx.showToast({ title: '已删除', icon: 'none' })
        page.load()
      },
    })
  },

  openForm() {
    this.setData({
      showForm: true,
      form: { title: '', artist: '', category: '流行', duration: '240' },
    })
  },

  closeForm() {
    this.setData({ showForm: false })
  },

  onFormInput(event) {
    const field = event.currentTarget.dataset.field
    const form = Object.assign({}, this.data.form)
    form[field] = event.detail.value
    this.setData({ form: form })
  },

  onPickCategory(event) {
    const category = event.currentTarget.dataset.category
    const form = Object.assign({}, this.data.form)
    form.category = category
    this.setData({ form: form })
  },

  async onSave() {
    const form = this.data.form
    if (!form.title.trim()) {
      wx.showToast({ title: '请填写歌名', icon: 'none' })
      return
    }
    if (this.data.saving) return
    this.setData({ saving: true })
    const res = await api.createSong({
      title: form.title.trim(),
      artist: form.artist.trim() || '未知',
      category: form.category,
      duration: Number(form.duration) > 0 ? Number(form.duration) : 240,
      status: 1,
    })
    this.setData({ saving: false })
    if (!res.ok) {
      wx.showToast({ title: res.message, icon: 'none' })
      return
    }
    this.setData({ showForm: false })
    wx.showToast({ title: '已加入曲库', icon: 'none' })
    this.load()
  },

  noop() {},
})
