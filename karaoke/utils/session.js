const { api } = require('./api')

/**
 * 页面进入时的会话引导：
 *   1. 本地没有 token → 匿名
 *   2. 有 token → 调 /api/profile/ensure 刷新档案（token 失效时服务端返回 401）
 */
async function bootstrap() {
  const app = getApp()

  if (!api.hasToken()) {
    return { ok: false, reason: 'anonymous' }
  }

  const profileRes = await api.ensureProfile('')
  if (!profileRes.ok) {
    if (profileRes.code === 'NOT_AUTHENTICATED' || profileRes.code === 'NO_PROFILE') {
      await api.signOut()
      return { ok: false, reason: 'anonymous' }
    }
    return { ok: false, reason: 'error', message: profileRes.message }
  }

  const profile = profileRes.data
  app.globalData.profile = profile

  return {
    ok: true,
    uid: profile.owner_id,
    profile: profile,
    isAdmin: profile && profile.role === 'admin',
    isSuperAdmin: !!(profile && profile.is_super === true),
    nickname: (profile && profile.nickname) || '来宾',
  }
}

function goLogin() {
  wx.reLaunch({ url: '/pages/login/login' })
}

module.exports = { bootstrap, goLogin }
