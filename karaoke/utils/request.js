const { BASE_URL, TIMEOUT } = require('./config')

const TOKEN_KEY = 'karaoke_token'

function getToken() {
  try {
    return wx.getStorageSync(TOKEN_KEY) || ''
  } catch (err) {
    return ''
  }
}

function setToken(token) {
  try {
    wx.setStorageSync(TOKEN_KEY, token || '')
  } catch (err) {
    /* 存储失败不影响本次请求，token 内存里也没有，下次需重新登录 */
  }
}

function clearToken() {
  try {
    wx.removeStorageSync(TOKEN_KEY)
  } catch (err) {
    /* 忽略 */
  }
}

/**
 * 小程序 wx.request 的 method 合法值不含 PATCH —— 官方文档只列了
 * OPTIONS / GET / HEAD / POST / PUT / DELETE / TRACE / CONNECT。
 * 传 PATCH 会直接走 fail 回调，表现为「点了没反应」，接口其实一条都没发出去。
 * 服务端已经用 fastify.mutate 同时注册了 PUT 和 PATCH，这里统一降级成 PUT。
 */
function realMethod(method) {
  return method === 'PATCH' ? 'PUT' : method
}

/**
 * 统一请求封装，返回固定结构：
 *   成功 { ok: true, data, count }
 *   失败 { ok: false, code, message }
 * code 为服务端错误码，由 api.js 翻译成中文。
 */
function request(method, path, data) {
  return new Promise(function (resolve) {
    const header = { 'content-type': 'application/json' }
    const token = getToken()
    if (token) header.Authorization = 'Bearer ' + token

    wx.request({
      url: BASE_URL + path,
      method: realMethod(method),
      data: data || {},
      header: header,
      timeout: TIMEOUT,
      success: function (res) {
        const body = res.data || {}
        const httpOk = res.statusCode >= 200 && res.statusCode < 300

        if (httpOk && body.ok) {
          resolve({
            ok: true,
            data: body.data === undefined ? null : body.data,
            count: body.count || 0,
          })
          return
        }

        // 登录态失效：清掉本地 token，页面会跳回登录
        if (res.statusCode === 401) clearToken()

        resolve({
          ok: false,
          code: body.code || 'HTTP_' + res.statusCode,
          message: '',
          detail: body.detail || null,
        })
      },
      fail: function (err) {
        // 小程序不支持的 method（如历史上的 PATCH）、域名未配、断网都会走这里。
        // errMsg 形如 "request:fail invalid method" / "request:fail url not in domain list"，
        // 保留下来供页面显示，否则只剩一句「网络不稳定」看不出真因。
        resolve({
          ok: false,
          code: 'NETWORK',
          message: '',
          detail: (err && err.errMsg) || '',
        })
      },
    })
  })
}

module.exports = { request, getToken, setToken, clearToken, TOKEN_KEY }
