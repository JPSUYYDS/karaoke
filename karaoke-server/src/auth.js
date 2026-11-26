'use strict'

const db = require('./db')
const config = require('./config')
const { E } = require('./errors')

const WX_URL = 'https://api.weixin.qq.com/sns/jscode2session'

/**
 * 用 wx.login 的 code 换取 openid。
 * 注意：code 只能用一次，5 分钟过期。
 */
async function exchangeCode(code) {
  if (!config.wxAppId || !config.wxSecret) {
    throw E.SERVER_ERROR('服务端未配置 WX_APPID / WX_SECRET')
  }

  const url =
    `${WX_URL}?appid=${encodeURIComponent(config.wxAppId)}` +
    `&secret=${encodeURIComponent(config.wxSecret)}` +
    `&js_code=${encodeURIComponent(code)}` +
    '&grant_type=authorization_code'

  let payload
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
    payload = await res.json()
  } catch (err) {
    throw E.WECHAT_LOGIN_FAILED('请求微信服务器失败: ' + err.message)
  }

  if (!payload || payload.errcode) {
    // 40029 code 无效 / 45011 频率限制 / 40163 code 已被使用
    throw E.WECHAT_LOGIN_FAILED(
      `微信返回 errcode=${payload && payload.errcode} errmsg=${payload && payload.errmsg}`
    )
  }
  if (!payload.openid) {
    throw E.WECHAT_LOGIN_FAILED('微信未返回 openid')
  }
  return payload.openid
}

/**
 * 建档 / 读档。只有 ADMIN_OPENIDS 里列出的 openid 才是超级管理员，
 * 其余所有人一律是普通用户（不再有"第一个登录者自动成为管理员"）。
 */
async function ensureProfile(openid, nickname) {
  const forcedAdmin = config.adminOpenids.includes(openid)
  const role = forcedAdmin ? 'admin' : 'user'
  // 新用户建档时给个默认名；已有档案且本次没传昵称时绝不动它
  const fallbackName = '来宾' + String(openid).slice(-4)
  const wanted = nickname ? String(nickname).trim().slice(0, 24) : null

  // 读全局默认每日额度（超级管理员在用户页统一设置），新用户建档时用它
  let defaultQuota = 5
  try {
    const { rows: srows } = await db.query(
      'SELECT default_quota FROM app_settings WHERE id = 1 LIMIT 1'
    )
    if (srows[0] && srows[0].default_quota != null) {
      defaultQuota = Number(srows[0].default_quota)
    }
  } catch (err) {
    // 表/列尚未就绪时回退到 5，不让登录流程因配置读取失败而崩
  }

  const { rows } = await db.query(
    `INSERT INTO user_profiles (owner_id, nickname, role, daily_quota, last_login_at)
     VALUES ($1, COALESCE($2::text, $5::text), $3, $6, now())
     ON CONFLICT (owner_id) DO UPDATE
       SET nickname = CASE WHEN $2::text IS NOT NULL THEN $2::text ELSE user_profiles.nickname END,
           role = CASE WHEN $4 THEN 'admin' ELSE user_profiles.role END,
           banned = CASE WHEN $4 THEN false ELSE user_profiles.banned END,
           last_login_at = now()
     RETURNING *`,
    [openid, wanted, role, forcedAdmin, fallbackName, defaultQuota]
  )
  return rows[0]
}

async function findProfile(openid) {
  const { rows } = await db.query(
    `SELECT * FROM user_profiles WHERE owner_id = $1 LIMIT 1`,
    [openid]
  )
  return rows[0] || null
}

/**
 * 注册鉴权装饰器：
 *   fastify.identityOnly —— 只校验 JWT，不要求已建档（登录接口用）
 *   fastify.authenticate —— 校验 JWT 并挂载 request.profile
 *   fastify.requireAdmin —— 在 authenticate 基础上要求管理员
 */
function decorate(fastify) {
  fastify.decorate('identityOnly', async function (request) {
    try {
      await request.jwtVerify()
    } catch (err) {
      throw E.NOT_AUTHENTICATED()
    }
    request.openid = request.user.sub
  })

  fastify.decorate('authenticate', async function (request) {
    try {
      await request.jwtVerify()
    } catch (err) {
      throw E.NOT_AUTHENTICATED()
    }
    request.openid = request.user.sub
    const profile = await findProfile(request.openid)
    if (!profile) throw E.NO_PROFILE()
    request.profile = profile
  })

  fastify.decorate('requireAdmin', async function (request) {
    await fastify.authenticate(request)

    // 超级管理员的权限来自 .env 的 ADMIN_OPENIDS，数据库里的 role / banned 只是缓存。
    // 一旦有人（包括自己）在界面上把他改成 user 或 banned=true，整个管理台就会被锁死。
    // 所以这里直接豁免，并顺手把数据库修正回来——下次登录前也自愈。
    const isSuper = config.adminOpenids.includes(request.profile.owner_id)
    request.isSuperAdmin = isSuper

    if (isSuper) {
      if (request.profile.role !== 'admin' || request.profile.banned) {
        await db.query(
          "UPDATE user_profiles SET role = 'admin', banned = false WHERE id = $1",
          [request.profile.id]
        )
        request.profile.role = 'admin'
        request.profile.banned = false
      }
      return
    }

    if (request.profile.role !== 'admin' || request.profile.banned) {
      throw E.FORBIDDEN()
    }
  })

  // 超级管理员专属：在 requireAdmin 基础上要求是 ADMIN_OPENIDS 里的一员。
  // 用于「收款码 / 操作日志 / 统一设置额度」这类只对店主本人开放的敏感功能。
  fastify.decorate('requireSuperAdmin', async function (request) {
    await fastify.requireAdmin(request)
    if (!request.isSuperAdmin) {
      throw E.FORBIDDEN()
    }
  })
}

module.exports = { exchangeCode, ensureProfile, findProfile, decorate }
