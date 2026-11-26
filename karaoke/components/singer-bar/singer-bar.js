const { resolveUrl } = require('../../utils/api')

Component({
  properties: {
    singers: { type: Array, value: [] },
    // 当前选中的歌手 ownerId，空字符串 = 任意歌手
    value: { type: String, value: '' },
    label: { type: String, value: '指定歌手' },
  },

  data: {
    decorated: [],
  },

  observers: {
    singers(list) {
      this.setData({
        decorated: (list || []).map(function (item) {
          return {
            ownerId: item.ownerId,
            nickname: item.nickname || '歌手',
            avatarUrl: resolveUrl(item.avatarUrl),
            initial: (item.nickname || '歌').slice(0, 1),
            songCount: item.songCount || 0,
          }
        }),
      })
    },
  },

  methods: {
    onPickAny() {
      this.triggerEvent('change', { ownerId: '', singer: null })
    },

    onPick(event) {
      const id = event.currentTarget.dataset.id
      const singer =
        (this.data.decorated || []).filter(function (item) {
          return item.ownerId === id
        })[0] || null
      this.triggerEvent('change', { ownerId: id, singer: singer })
    },
  },
})
