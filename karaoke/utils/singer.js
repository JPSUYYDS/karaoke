const { api } = require('./api')
const { showModal } = require('./modal')

/**
 * 「指定歌手」的选择与「会不会唱」的确认。
 *
 * 选择存在本地存储里，点歌台和歌曲详情页共用同一个选择，
 * 用户在一个页面选了歌手，另一个页面也保持一致。
 * 选择的合法性（是否还是管理员、是否被封禁）由服务端判定，
 * 列表刷新时发现选的人已不在列表里会自动清空。
 */

const KEY = 'selected_singer'

function getSelected() {
  try {
    const raw = wx.getStorageSync(KEY)
    if (!raw || !raw.ownerId) return null
    return { ownerId: raw.ownerId, nickname: raw.nickname || '歌手' }
  } catch (err) {
    return null
  }
}

function setSelected(singer) {
  try {
    if (!singer || !singer.ownerId) {
      wx.removeStorageSync(KEY)
      return
    }
    wx.setStorageSync(KEY, {
      ownerId: singer.ownerId,
      nickname: singer.nickname || '歌手',
    })
  } catch (err) {
    /* 存储失败不影响本次选择，只是下次进页面要重选 */
  }
}

function clearSelected() {
  setSelected(null)
}

/** 拉歌手列表，并顺手清掉已经失效的选择 */
async function loadSingers() {
  const res = await api.listSingers()
  if (!res.ok) {
    return { ok: false, message: res.message, singers: [], selected: getSelected() }
  }
  const singers = res.data || []
  let selected = getSelected()
  if (selected && !singers.some((s) => s.ownerId === selected.ownerId)) {
    clearSelected()
    selected = null
  }
  return { ok: true, singers: singers, selected: selected }
}

function modal(options) {
  return showModal({
    title: options.title,
    content: options.content,
    confirmText: options.confirmText || '确定',
    cancelText: options.cancelText || '取消',
    confirmColor: options.confirmColor || '#ff3b5c',
  })
}

/** 「XX 还没收录这首歌，是否继续点歌」——继续返回 true */
function askAnyway(title, singerName) {
  const name = singerName || (getSelected() || {}).nickname || '这位歌手'
  return modal({
    title: '歌手可能不会唱',
    content:
      name +
      ' 的歌单里还没有《' +
      (title || '这首歌') +
      '》，可能不会唱。仍要点这首歌吗？',
    confirmText: '继续点歌',
    cancelText: '换一首',
  })
}

/**
 * 点歌前过一道「会不会唱」的确认。
 * 返回 { ok, singerId, force }：ok=false 表示用户放弃点歌。
 */
async function confirmIfUnknown(ref) {
  const selected = getSelected()
  if (!selected) return { ok: true, singerId: '', force: false }

  const res = await api.checkSinger(selected.ownerId, ref || {})
  // 查不到就交给服务端判定，别因为一次网络抖动拦住用户
  if (!res.ok) return { ok: true, singerId: selected.ownerId, force: false }
  if (res.data && res.data.known) return { ok: true, singerId: selected.ownerId, force: false }

  const go = await askAnyway((ref && ref.title) || '', selected.nickname)
  if (!go) return { ok: false }
  return { ok: true, singerId: selected.ownerId, force: true }
}

module.exports = {
  getSelected,
  setSelected,
  clearSelected,
  loadSingers,
  askAnyway,
  confirmIfUnknown,
}
