const { api } = require('../../../utils/api')
const { bootstrap, goLogin } = require('../../../utils/session')
const { dateText } = require('../../../utils/format')
const { showModal } = require('../../../utils/modal')
const theme = require('../../../utils/theme')

Page({
  data: {
    loading: true,
    themeClass: '',
    errorText: '',
    total: 0,
    songs: [],
    keyword: '',
    // 搜索时从曲库 / 在线曲库拉到的可加入结果
    library: [],
    online: [],
    searching: false,
    manualMode: false,
    manualTitle: '',
    manualArtist: '',
    busy: '',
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

    const res = await api.mySingerSongs(this.data.keyword)
    if (!res.ok) {
      this.setData({ loading: false, errorText: res.message })
      return
    }

    const rows = (res.data && res.data.songs) || []
    this.setData({
      loading: false,
      errorText: '',
      total: (res.data && res.data.total) || 0,
      songs: rows.map(function (item) {
        return {
          id: item.id,
          songId: item.song_id || '',
          sourceId: item.source_id || '',
          title: item.title,
          artist: item.artist || '未知',
          added: dateText(item.created_at),
        }
      }),
    })

    if (this.data.keyword) {
      this.searchLibrary()
    } else {
      this.setData({ library: [], online: [] })
    }
  },

  onKeyword(event) {
    const keyword = event.detail.value
    this.setData({ keyword: keyword })
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.load()
    }, 320)
  },

  onClearKeyword() {
    this.setData({ keyword: '', library: [], online: [] })
    this.load()
  },

  // 搜索可加入的曲目：本地曲库 + 在线曲库，已在歌单里的标出来
  async searchLibrary() {
    const keyword = (this.data.keyword || '').trim()
    if (!keyword) return

    this.setData({ searching: true })
    const results = await Promise.all([api.listAllSongs(keyword), api.searchOnline(keyword, 20)])
    const localRes = results[0]
    const onlineRes = results[1]

    const mySongIds = {}
    const mySourceIds = {}
    const myTitles = {}
    this.data.songs.forEach(function (item) {
      if (item.songId) mySongIds[String(item.songId)] = true
      if (item.sourceId) mySourceIds[String(item.sourceId)] = true
      myTitles[item.title] = true
    })

    const library = (localRes.ok ? localRes.data || [] : []).slice(0, 40).map(function (item) {
      return {
        songId: item.id,
        title: item.title,
        artist: item.artist || '未知',
        added: !!mySongIds[String(item.id)] || !!myTitles[item.title],
      }
    })

    const online = (onlineRes.ok ? onlineRes.data || [] : [])
      .filter(function (item) {
        // 本地曲库已经能搜到的就不重复列了
        return !library.some(function (l) {
          return l.title === item.title && l.artist === item.artist
        })
      })
      .slice(0, 20)
      .map(function (item) {
        return {
          sourceId: item.source_id,
          title: item.title,
          artist: item.artist || '未知',
          added: !!mySourceIds[String(item.source_id)] || !!myTitles[item.title],
        }
      })

    this.setData({ searching: false, library: library, online: online })
  },

  async addOne(payload, name) {
    if (this.data.busy) return
    this.setData({ busy: 'add' })
    const res = await api.addSingerSongs(payload)
    this.setData({ busy: '' })
    if (!res.ok) {
      wx.showToast({ title: res.message, icon: 'none' })
      return
    }
    const added = res.data && res.data.added
    const songName = name || payload.title || '这首歌'
    if (added) {
      // 成功：toast 明确显示已加入
      wx.showToast({ title: '已加入：' + songName, icon: 'none', duration: 2000 })
    } else {
      // 重复：用模态框明确告知，避免 toast 一闪而过看不到
      showModal({
        title: '已在歌单中',
        content: '《' + songName + '》已经存在你的歌单里了。',
        showCancel: false,
        confirmText: '知道了',
      })
    }
    this.load()
  },

  onAddLocal(event) {
    const dataset = event.currentTarget.dataset
    if (dataset.added === true || dataset.added === 'true') {
      wx.showToast({ title: '已经在歌单里了', icon: 'none' })
      return
    }
    this.addOne({ songId: dataset.id }, dataset.title)
  },

  onAddOnline(event) {
    const dataset = event.currentTarget.dataset
    if (dataset.added === true || dataset.added === 'true') {
      wx.showToast({ title: '已经在歌单里了', icon: 'none' })
      return
    }
    this.addOne(
      { sourceId: dataset.source, title: dataset.title, artist: dataset.artist },
      dataset.title
    )
  },

  // ---------- 手动添加 ----------

  openManual() {
    this.setData({ manualMode: true, manualTitle: this.data.keyword || '', manualArtist: '' })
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
    const name = title
    this.setData({ manualMode: false })
    await this.addOne({ title: title, artist: this.data.manualArtist || '' }, name)
  },

  // ---------- 我的歌单 ----------

  onRemove(event) {
    const id = event.currentTarget.dataset.id
    const title = event.currentTarget.dataset.title
    const page = this
    showModal({
      title: '移出歌单',
      content: '把《' + title + '》从你的歌单里移除？之后用户点这首歌时会被提示「你可能不会唱」。',
      confirmText: '移除',
      confirmColor: '#ff3b5c',
      async success(res) {
        if (!res.confirm) return
        const result = await api.removeSingerSong(id)
        if (!result.ok) {
          wx.showToast({ title: result.message, icon: 'none' })
          return
        }
        wx.showToast({ title: '已移除', icon: 'none' })
        page.load()
      },
    })
  },

  onClearAll() {
    const page = this
    const total = this.data.total
    if (total === 0) return
    showModal({
      title: '清空歌单',
      content: '将移除你歌单里的全部 ' + total + ' 首歌，之后点歌时都会被提示未收录。确定吗？',
      confirmText: '清空',
      confirmColor: '#ff3b5c',
      async success(res) {
        if (!res.confirm) return
        page.setData({ busy: 'clear' })
        const result = await api.clearSingerSongs()
        page.setData({ busy: '' })
        if (!result.ok) {
          wx.showToast({ title: result.message, icon: 'none' })
          return
        }
        wx.showToast({ title: '歌单已清空', icon: 'none' })
        page.load()
      },
    })
  },
})
