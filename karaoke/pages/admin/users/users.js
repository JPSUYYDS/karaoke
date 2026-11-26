const { api, resolveUrl } = require('../../../utils/api')
const { bootstrap, goLogin } = require('../../../utils/session')
const { dateText } = require('../../../utils/format')
const { showModal } = require('../../../utils/modal')
const theme = require('../../../utils/theme')

// 失败原因：中文文案 + 原始 errMsg（request:fail invalid method 之类），别再用一闪而过的 toast
function failText(result) {
  const message = (result && result.message) || '操作失败，请稍后重试'
  const detail = result && result.detail
  return detail ? message + '\n\n' + detail : message
}

// 失败提示也走全局圆弧弹窗
function toastFail(result) {
  showModal({
    title: '操作失败',
    content: failText(result),
    showCancel: false,
    confirmText: '知道了',
    danger: true,
  })
}

// 展示确认弹窗，返回 Promise<boolean>：true=点确认，false=点取消
function showConfirm(options) {
  return showModal(options)
}

// 统一包一层：任何异常都变成可见的弹窗，不再静默
async function guard(action, body) {
  try {
    await body()
  } catch (err) {
    wx.hideLoading()
    toastFail({
      message: '操作异常',
      detail: (err && (err.errMsg || err.message)) || String(err),
    })
    console.error('[users] ' + action + ' 出错', err)
  }
}

Page({
  data: {
    loading: true,
    themeClass: '',
    errorText: '',
    users: [],
    total: 0,
    adminCount: 0,
    myId: '',
    keyword: '',
    batchQuota: 5,
    batchBusy: false,
    isSuperAdmin: false,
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

  onKeyword(event) {
    const keyword = event.detail.value
    this.setData({ keyword: keyword })
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.load()
    }, 320)
  },

  onClearKeyword() {
    this.setData({ keyword: '' })
    this.load()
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

    const res = await api.listUsers(this.data.keyword)
    if (!res.ok) {
      // 被限制点歌的管理员连管理台都进不来，这里把话说明白，别只甩一句「没有管理员权限」
      const hint =
        res.code === 'FORBIDDEN'
          ? '没有管理员权限。若你本身就是管理员，可能是账号被「限制点歌」了（限制会连带关闭管理台），请联系超级管理员解除。'
          : res.message
      this.setData({ loading: false, errorText: hint })
      return
    }

    // 顺带读全局默认额度，用于「统一设置」面板的初始值
    const settingsRes = await api.getSettings()
    const defaultQuota = settingsRes.ok && settingsRes.data ? settingsRes.data.default_quota : null

    const rows = res.data || []
    const adminCount = rows.filter(function (item) {
      return item.role === 'admin'
    }).length

    this.setData({
      loading: false,
      errorText: '',
      myId: auth.uid,
      isSuperAdmin: auth.isSuperAdmin === true,
      total: rows.length,
      adminCount: adminCount,
      batchQuota: defaultQuota != null && defaultQuota >= 0 ? defaultQuota : this.data.batchQuota,
      users: rows.map(function (item) {
        return {
          id: item.id,
          nickname: item.nickname || '来宾',
          initial: (item.nickname || '来').slice(0, 1),
          avatarUrl: resolveUrl(item.avatar_url),
          role: item.role,
          isAdmin: item.role === 'admin',
          // 超级管理员（.env 的 ADMIN_OPENIDS）：任何人都不能在界面上动
          isSuper: item.is_super === true,
          isMe: item.is_me === true || item.owner_id === auth.uid,
          quota: item.daily_quota || 0,
          banned: item.banned === true,
          joined: dateText(item.created_at),
        }
      }),
    })
  },

  async onQuota(event) {
    const ds = event.currentTarget.dataset
    const id = ds.id
    const quota = Number(ds.quota)
    const delta = Number(ds.delta)
    const next = Math.min(50, Math.max(0, quota + delta))
    if (next === quota) return
    await guard('调整额度', async () => {
      const res = await api.updateUser(id, { daily_quota: next })
      if (!res.ok) {
        toastFail(res)
        return
      }
      this.load()
    })
  },

  onBatchDelta(event) {
    const delta = Number(event.currentTarget.dataset.delta)
    const next = Math.min(999, Math.max(0, this.data.batchQuota + delta))
    this.setData({ batchQuota: next })
  },

  async onApplyBatch() {
    const quota = this.data.batchQuota
    await guard('统一设置额度', async () => {
      const ok = await showConfirm({
        title: '统一设置额度',
        content: '将把所有普通用户的每日点歌次数统一设为 ' + quota + ' 次/天，并作为之后新注册用户的默认额度。此操作不可撤销，是否继续？',
        confirmText: '确认应用',
        danger: true,
      })
      if (!ok) return

      this.setData({ batchBusy: true })
      const res = await api.batchSetQuota(quota)
      this.setData({ batchBusy: false })
      if (!res.ok) {
        toastFail(res)
        return
      }
      wx.showToast({ title: '已统一设为 ' + quota + ' 次/天', icon: 'none' })
      this.load()
    })
  },

  async onToggleBan(event) {
    const ds = event.currentTarget.dataset
    const id = ds.id
    // dataset 里布尔会变成字符串 "true"/"false"，必须显式转回布尔
    const banned = ds.banned === true || ds.banned === 'true'
    const nickname = ds.nickname

    await guard('限制点歌', async () => {
      const ok = await showConfirm({
        title: banned ? '解除限制' : '限制点歌',
        content: banned
          ? '将恢复「' + nickname + '」的点歌权限。'
          : '「' + nickname + '」将无法再点歌，已排队的歌曲仍会保留。',
        confirmText: banned ? '解除' : '限制',
        danger: true,
      })
      if (!ok) return

      wx.showLoading({ title: '正在保存', mask: true })
      const result = await api.updateUser(id, { banned: !banned })
      wx.hideLoading()
      if (!result.ok) {
        toastFail(result)
        return
      }
      wx.showToast({ title: banned ? '已解除' : '已限制', icon: 'none' })
      this.load()
    })
  },

  async onToggleRole(event) {
    const ds = event.currentTarget.dataset
    const id = ds.id
    const isAdmin = ds.isadmin === true || ds.isadmin === 'true'
    const isMe = ds.isme === true || ds.isme === 'true'
    const nickname = ds.nickname
    const adminCount = this.data.adminCount

    await guard('修改角色', async () => {
      if (isMe) {
        await showConfirm({
          title: '不能修改自己的角色',
          content: '这是你自己的账号，不能在这里调整。请让另一位管理员操作。',
          showCancel: false,
        })
        return
      }
      if (isAdmin && adminCount <= 1) {
        await showConfirm({
          title: '至少保留一位管理员',
          content: '当前只有一位超级管理员，无法降级。',
          showCancel: false,
        })
        return
      }

      const ok = await showConfirm({
        title: isAdmin ? '取消管理员' : '设为超级管理员',
        content: isAdmin
          ? '「' + nickname + '」将失去管理台权限。'
          : '「' + nickname + '」将获得曲库、队列、用户与数据的全部管理权限。',
        confirmText: isAdmin ? '取消权限' : '设为管理员',
        danger: true,
      })
      if (!ok) return

      wx.showLoading({ title: '正在保存', mask: true })
      const result = await api.updateUser(id, { role: isAdmin ? 'user' : 'admin' })
      wx.hideLoading()
      if (!result.ok) {
        toastFail(result)
        return
      }
      wx.showToast({ title: isAdmin ? '已取消管理员' : '已设为管理员', icon: 'none' })
      this.load()
    })
  },

  async onDeleteUser(event) {
    const ds = event.currentTarget.dataset
    const id = ds.id
    const nickname = ds.nickname

    await guard('删除用户', async () => {
      const ok = await showConfirm({
        title: '删除用户',
        content: '将删除「' + nickname + '」的账号，并清理其点歌记录、歌单和订单。操作日志会保留。此操作不可撤销，是否继续？',
        confirmText: '确认删除',
        danger: true,
      })
      if (!ok) return

      wx.showLoading({ title: '正在删除', mask: true })
      const result = await api.deleteUser(id)
      wx.hideLoading()
      if (!result.ok) {
        toastFail(result)
        return
      }
      wx.showToast({ title: '已删除', icon: 'none' })
      this.load()
    })
  },
})
