Component({
  options: {
    styleIsolation: 'apply-shared',
  },

  properties: {
    visible: { type: Boolean, value: false },
    title: { type: String, value: '' },
    content: { type: String, value: '' },
    showCancel: { type: Boolean, value: true },
    cancelText: { type: String, value: '取消' },
    confirmText: { type: String, value: '确定' },
    danger: { type: Boolean, value: false },
    themeClass: { type: String, value: '' },
  },

  methods: {
    noop() {},

    onConfirm() {
      this._settle(true)
    },

    onCancel() {
      this._settle(false)
    },

    onMaskTap() {
      // 点击遮罩不关闭，与 wx.showModal 一致（需显式点按钮）
    },

    _settle(value) {
      const resolve = this._resolve
      this._resolve = null
      this.setData({ visible: false })
      if (resolve) resolve(!!value)
    },
  },
})
