Component({
  properties: {
    tabs: {
      type: Array,
      value: [],
    },
    current: {
      type: String,
      value: '',
    },
    theme: {
      type: String,
      value: 'user',
    },
    themeClass: {
      type: String,
      value: '',
    },
  },

  methods: {
    onTap(event) {
      const key = event.currentTarget.dataset.key
      if (key === this.data.current) return
      const target = this.data.tabs.filter(function (item) {
        return item.key === key
      })[0]
      if (!target) return
      wx.reLaunch({ url: '/' + target.path })
    },
  },
})
