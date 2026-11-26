// 全局圆弧弹窗：统一替换 wx.showModal。
// 用法与 wx.showModal 一致，返回 Promise<boolean>（true=确认，false=取消），
// 也支持传入 success / fail / complete 回调。
//
// 依赖：页面 WXML 里放 <modal id="g-modal" />，并在 app.json 全局注册 components/modal。
function currentModal() {
  const pages = getCurrentPages()
  const page = pages[pages.length - 1]
  if (!page) return null
  return page.selectComponent && page.selectComponent('#g-modal')
}

function showModal(options) {
  const opts = options || {}
  return new Promise(function (resolve) {
    const comp = currentModal()
    if (!comp) {
      // 兜底：组件没挂载时退回系统弹窗
      wx.showModal({
        title: opts.title,
        content: opts.content,
        showCancel: opts.showCancel,
        cancelText: opts.cancelText,
        cancelColor: opts.cancelColor,
        confirmText: opts.confirmText,
        confirmColor: opts.confirmColor,
        success: function (res) {
          resolve(!!res.confirm)
          if (opts.success) opts.success({ confirm: !!res.confirm, cancel: !res.confirm })
        },
        fail: function () {
          resolve(false)
          if (opts.fail) opts.fail()
        },
      })
      return
    }
    const danger =
      opts.danger === true ||
      (opts.confirmColor && String(opts.confirmColor).toLowerCase() !== '#576b95')
    comp._resolve = function (val) {
      resolve(!!val)
      if (opts.success) opts.success({ confirm: !!val, cancel: !val })
      if (opts.complete) opts.complete({ confirm: !!val, cancel: !val })
    }
    comp.setData({
      visible: true,
      title: opts.title || '',
      content: opts.content || '',
      showCancel: opts.showCancel !== false,
      cancelText: opts.cancelText || '取消',
      confirmText: opts.confirmText || '确定',
      danger: danger,
    })
  })
}

module.exports = { showModal }
