const { request, getToken, setToken, clearToken } = require('./request')
const { BASE_URL } = require('./config')

// 服务端错误码 → 中文提示。要加新错误码，只改这里。
const ERROR_TEXT = {
  NOT_AUTHENTICATED: '登录状态已失效，请重新登录',
  NO_PROFILE: '账户初始化失败，请重新登录',
  BANNED: '你已被限制点歌，请联系现场管理员',
  CLOSED: '当前已暂停点歌，请稍后再试',
  QUEUE_FULL: '排队已满，请稍后再点',
  QUOTA_EXCEEDED: '今日点歌次数已用完',
  SONG_UNAVAILABLE: '这首歌已下架',
  FORBIDDEN: '没有管理员权限',
  VALIDATION: '提交的信息不合法',
  WECHAT_LOGIN_FAILED: '微信登录失败，请重试',
  UPSTREAM_SEARCH_FAILED: '在线曲库暂时不可用，可手动输入歌名点歌',
  LYRIC_UNAVAILABLE: '暂时拿不到歌词，稍后再试',
  SINGER_NOT_READY: '这位歌手的歌单里还没有这首歌',
  SINGER_NOT_FOUND: '这位歌手已不在了，请重新选择',
  NOT_FOUND: '数据不存在或已变更',
  ROLE_LOCKED: '该账号的管理员身份由服务器 ADMIN_OPENIDS 指定，需改配置才能取消',
  PROTECTED: '超级管理员不可操作',
  NETWORK: '网络不稳定，请稍后重试',
  SERVER_ERROR: '服务异常，请稍后重试',
  DB_UNAVAILABLE: '服务暂时不可用，请稍后重试',
}

function text(code, fallback) {
  return ERROR_TEXT[code] || fallback || '操作失败，请稍后重试'
}

/** 失败时补上中文文案 */
function wrap(promise, fallback) {
  return promise.then(function (res) {
    if (res.ok) return res
    return {
      ok: false,
      code: res.code,
      message: res.message || text(res.code, fallback),
      // 原始 errMsg（如 request:fail invalid method）留给页面排查用
      detail: res.detail || null,
    }
  })
}

function qs(params) {
  const parts = []
  Object.keys(params || {}).forEach(function (key) {
    const value = params[key]
    if (value === undefined || value === null || value === '') return
    parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(value))
  })
  return parts.length ? '?' + parts.join('&') : ''
}

const api = {
  hasToken() {
    return !!getToken()
  },

  // 本地判断登录态，无网络请求
  getSession() {
    if (!getToken()) return Promise.resolve({ ok: true, data: null })
    return Promise.resolve({ ok: true, data: { user: { id: 'me', name: '' } } })
  },

  signInWechat() {
    return new Promise(function (resolve) {
      wx.login({
        success: async function (loginRes) {
          if (!loginRes.code) {
            resolve({ ok: false, message: '微信登录失败，请重试' })
            return
          }
          const res = await wrap(
            request('POST', '/api/auth/wechat', { code: loginRes.code }),
            '微信登录失败，请重试'
          )
          if (!res.ok) {
            resolve(res)
            return
          }
          setToken(res.data.token)
          resolve({ ok: true, data: res.data.profile })
        },
        fail: function () {
          resolve({ ok: false, message: '微信登录失败，请重试' })
        },
      })
    })
  },

  signOut() {
    return wrap(request('POST', '/api/auth/logout'), '退出失败').then(function (res) {
      clearToken()
      return { ok: true, data: null }
    })
  },

  ensureProfile(nickname) {
    return wrap(request('POST', '/api/profile/ensure', { nickname: nickname || '' }), '账户初始化失败')
  },

  getProfile() {
    return wrap(request('GET', '/api/me'), '读取账户资料失败')
  },

  // 更新自己的昵称 / 头像
  updateMe(patch) {
    return wrap(request('PATCH', '/api/me', patch), '保存资料失败')
  },

  // 上传头像（base64），返回持久化 URL
  uploadAvatar(base64) {
    return wrap(request('POST', '/api/upload/avatar', { data: base64 }), '头像上传失败')
  },

  // 上传打赏码（kind: 'wechat' 个人微信二维码 / 'pay' 收款码）
  uploadTipQrcode(kind, base64) {
    return wrap(
      request('POST', '/api/upload/tip-qrcode', { kind: kind, data: base64 }),
      '打赏码上传失败'
    )
  },

  // ---------- 曲库 ----------
  listSongs(params) {
    const options = params || {}
    return wrap(
      request(
        'GET',
        '/api/songs' +
          qs({
            keyword: options.keyword,
            category: options.category === '全部' ? '' : options.category,
            limit: 60,
          })
      ),
      '曲库加载失败'
    )
  },

  // 在线曲库搜索（网易云代理）
  searchOnline(keyword, limit) {
    return wrap(
      request('GET', '/api/search/online' + qs({ keyword: keyword, limit: limit || 30 })),
      '在线曲库搜索失败'
    )
  },

  // 手动点歌：自定义歌名入队
  // options: { singerId, force } —— force = 歌手歌单没收录也照点（用户已确认）
  manualEnqueue(title, artist, sourceId, remark, options) {
    const opts = options || {}
    return wrap(
      request('POST', '/api/queue/manual', {
        title: title,
        artist: artist || '',
        sourceId: sourceId || '',
        remark: remark || '',
        singerId: opts.singerId || '',
        force: !!opts.force,
      }),
      '点歌失败'
    )
  },

  // 取歌词（LRC 已解析成 [{t, text, tr?}]）
  getLyrics(params) {
    const p = params || {}
    return wrap(
      request('GET', '/api/lyrics' + qs({ title: p.title, artist: p.artist, id: p.id })),
      '歌词加载失败'
    )
  },

  listAllSongs(keyword) {
    return wrap(request('GET', '/api/songs/admin/list' + qs({ keyword: keyword })), '曲库加载失败')
  },

  getSong(id) {
    return wrap(request('GET', '/api/songs/' + encodeURIComponent(id)), '歌曲信息加载失败')
  },

  createSong(payload) {
    return wrap(request('POST', '/api/songs', payload), '新增歌曲失败')
  },

  updateSong(id, patch) {
    return wrap(request('PATCH', '/api/songs/' + encodeURIComponent(id), patch), '更新歌曲失败')
  },

  deleteSong(id) {
    return wrap(request('DELETE', '/api/songs/' + encodeURIComponent(id)), '删除歌曲失败')
  },

  countSongs() {
    return wrap(request('GET', '/api/songs/count'), '统计曲库失败')
  },

  // ---------- 队列 ----------
  getQueue() {
    return wrap(request('GET', '/api/queue'), '队列加载失败')
  },

  myItems() {
    return wrap(request('GET', '/api/queue/mine'), '点歌记录加载失败')
  },

  enqueue(songId, remark, options) {
    const opts = options || {}
    return wrap(
      request('POST', '/api/queue', {
        songId: songId,
        remark: remark || '',
        singerId: opts.singerId || '',
        force: !!opts.force,
      }),
      '点歌失败'
    )
  },

  cancelItem(id) {
    return wrap(request('POST', '/api/queue/' + encodeURIComponent(id) + '/cancel'), '取消失败')
  },

  advanceQueue() {
    return wrap(request('POST', '/api/queue/advance'), '切歌失败')
  },

  setItemStatus(id, status) {
    return wrap(
      request('PATCH', '/api/queue/' + encodeURIComponent(id) + '/status', { status: status }),
      '更新队列失败'
    )
  },

  pinItem(id) {
    return wrap(request('POST', '/api/queue/' + encodeURIComponent(id) + '/pin'), '置顶失败')
  },

  removeItem(id) {
    return wrap(request('DELETE', '/api/queue/' + encodeURIComponent(id)), '删除失败')
  },

  clearQueue() {
    return wrap(request('POST', '/api/queue/clear'), '清空失败')
  },

  countTodayQueued() {
    return wrap(request('GET', '/api/queue/count-today'), '统计今日点歌失败')
  },

  countAllQueued() {
    return wrap(request('GET', '/api/queue/count-all'), '统计历史点歌失败')
  },

  // 历史点歌记录（管理台）：支持日期范围 + 用户 + 歌曲关键词查询
  history(params) {
    const p = params || {}
    return wrap(
      request(
        'GET',
        '/api/queue/history' +
          qs({
            startDate: p.startDate,
            endDate: p.endDate,
            user: p.user,
            song: p.song,
            page: p.page,
            pageSize: p.pageSize,
          })
      ),
      '历史点歌加载失败'
    )
  },

  // 我的额度：剩余点歌次数
  getQuota() {
    return wrap(request('GET', '/api/quota'), '读取点歌额度失败')
  },

  // ---------- 歌手与歌单 ----------
  // 可点名的歌手（管理员 / 驻场歌手）
  listSingers() {
    return wrap(request('GET', '/api/singers'), '歌手列表加载失败')
  },

  // 某位歌手的歌单（公开）
  getSingerSongs(singerId, keyword) {
    return wrap(
      request(
        'GET',
        '/api/singers/' + encodeURIComponent(singerId) + '/songs' + qs({ keyword: keyword || '' })
      ),
      '歌单加载失败'
    )
  },

  // 这位歌手会不会这首歌（点歌前预判）
  checkSinger(singerId, ref) {
    const r = ref || {}
    return wrap(
      request(
        'GET',
        '/api/singers/' +
          encodeURIComponent(singerId) +
          '/check' +
          qs({ title: r.title, artist: r.artist, songId: r.songId, sourceId: r.sourceId })
      ),
      '查询歌单失败'
    )
  },

  // 我的歌单（歌手本人）
  mySingerSongs(keyword) {
    return wrap(
      request('GET', '/api/singers/me/songs' + qs({ keyword: keyword || '' })),
      '我的歌单加载失败'
    )
  },

  // 添加会唱的歌：{ title, artist, songId, sourceId } 或 { items: [...] }
  addSingerSongs(payload) {
    return wrap(request('POST', '/api/singers/me/songs', payload), '添加失败')
  },

  removeSingerSong(id) {
    return wrap(
      request('DELETE', '/api/singers/me/songs/' + encodeURIComponent(id)),
      '移除失败'
    )
  },

  clearSingerSongs() {
    return wrap(request('POST', '/api/singers/me/songs/clear'), '清空失败')
  },

  mySingerProfile() {
    return wrap(request('GET', '/api/singers/me'), '读取歌单概况失败')
  },

  // ---------- 设置 ----------
  getSettings() {
    return wrap(request('GET', '/api/settings'), '读取设置失败')
  },

  updateSettings(patch) {
    return wrap(request('PATCH', '/api/settings', patch), '更新设置失败')
  },

  // ---------- 用户 ----------
  listUsers(keyword) {
    return wrap(request('GET', '/api/users' + qs({ keyword: keyword || '' })), '用户列表加载失败')
  },

  updateUser(id, patch) {
    return wrap(request('PATCH', '/api/users/' + encodeURIComponent(id), patch), '更新用户失败')
  },

  deleteUser(id) {
    return wrap(request('DELETE', '/api/users/' + encodeURIComponent(id)), '删除用户失败')
  },

  batchSetQuota(quota) {
    return wrap(request('POST', '/api/users/batch-quota', { quota: quota }), '统一设置额度失败')
  },

  // ---------- 操作日志 ----------
  listLogs(params) {
    const p = params || {}
    return wrap(
      request(
        'GET',
        '/api/logs' + qs({ keyword: p.keyword, action: p.action, page: p.page, pageSize: p.pageSize })
      ),
      '日志加载失败'
    )
  },

  listLogActions() {
    return wrap(request('GET', '/api/logs/actions'), '动作清单加载失败')
  },
}

// 把服务端返回的相对头像路径（如 /uploads/xxx.png）补全成完整 URL
function resolveUrl(url) {
  if (!url) return ''
  if (/^https?:\/\//.test(url)) return url
  if (url.charAt(0) === '/') return BASE_URL + url
  return BASE_URL + '/' + url
}

module.exports = { api, text, resolveUrl }
