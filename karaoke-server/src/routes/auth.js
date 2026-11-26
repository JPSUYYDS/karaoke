'use strict'

const db = require('../db')
const auth = require('../auth')
const config = require('../config')
const { E } = require('../errors')

// 给 profile 附加 is_super 标记，前端据此判断是否对超级管理员开放敏感功能
function withSuperFlag(profile) {
  if (!profile) return profile
  return Object.assign({}, profile, {
    is_super: config.adminOpenids.includes(profile.owner_id),
  })
}

module.exports = async function authRoutes(fastify) {
  // 微信登录：code 换 openid，建档，签发 JWT
  fastify.post('/auth/wechat', async (request, reply) => {
    const code = request.body && request.body.code
    if (typeof code !== 'string' || code.length < 8) {
      throw E.VALIDATION('code 无效')
    }
    const openid = await auth.exchangeCode(code)
    const profile = await auth.ensureProfile(openid, request.body && request.body.nickname)
    const token = await reply.jwtSign({ sub: openid })
    return reply.send(fastify.ok({ token, profile: withSuperFlag(profile) }))
  })

  // 建档 / 更新昵称（登录后调用；已存在则返回现有档案）
  fastify.post('/profile/ensure', { preHandler: fastify.identityOnly }, async (request, reply) => {
    const nickname = request.body && request.body.nickname
    const profile = await auth.ensureProfile(request.openid, nickname)
    return reply.send(fastify.ok(withSuperFlag(profile)))
  })

  fastify.get('/me', { preHandler: fastify.authenticate }, async (request, reply) => {
    return reply.send(fastify.ok(withSuperFlag(request.profile)))
  })

  // 用户更新自己的昵称 / 头像
  fastify.mutate('/me', { preHandler: fastify.authenticate }, async (request, reply) => {
    const body = request.body || {}
    const sets = []
    const values = []

    if (body.nickname !== undefined) {
      const nickname = String(body.nickname).trim().slice(0, 24)
      if (!nickname) throw E.VALIDATION('昵称不能为空')
      values.push(nickname)
      sets.push(`nickname = $${values.length}`)
    }
    if (body.avatar_url !== undefined) {
      const avatar = String(body.avatar_url).trim().slice(0, 500) || null
      // 只接受本站上传目录下的相对路径，挡掉本地临时路径（wxfile://…）等脏数据
      if (avatar !== null && !/^\/uploads\/[a-zA-Z0-9._-]+$/.test(avatar)) {
        throw E.VALIDATION('头像地址不合法')
      }
      values.push(avatar)
      sets.push(`avatar_url = $${values.length}`)
    }
    if (sets.length === 0) throw E.VALIDATION('没有可更新的字段')

    values.push(request.openid)
    const { rows } = await db.query(
      `UPDATE user_profiles SET ${sets.join(', ')} WHERE owner_id = $${values.length} RETURNING *`,
      values
    )
    if (!rows[0]) throw E.NO_PROFILE()

    // 改了昵称同步队列显示名
    if (body.nickname !== undefined) {
      await db.query(
        `UPDATE queue_items SET owner_name = $1 WHERE owner_id = $2`,
        [rows[0].nickname, request.openid]
      )
    }

    return reply.send(fastify.ok(rows[0]))
  })

  // 退出登录：JWT 无状态，服务端只做记录，真正的清理在客户端删 token
  fastify.post('/auth/logout', { preHandler: fastify.identityOnly }, async (request, reply) => {
    return reply.send(fastify.ok({ ok: true }))
  })
}
