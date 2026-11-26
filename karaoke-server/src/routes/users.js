'use strict'

const db = require('../db')
const config = require('../config')
const oplog = require('../logger')
const { E } = require('../errors')

function pickInt(value) {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

function sanitizeUserPatch(payload) {
  const out = {}
  if (payload.nickname !== undefined) {
    const v = String(payload.nickname).trim().slice(0, 24)
    if (!v) throw E.VALIDATION('昵称不能为空')
    out.nickname = v
  }
  if (payload.role !== undefined) {
    if (!['user', 'admin'].includes(payload.role)) throw E.VALIDATION('role 非法')
    out.role = payload.role
  }
  if (payload.daily_quota !== undefined) {
    const q = Number(payload.daily_quota)
    if (!Number.isInteger(q) || q < 0 || q > 999) throw E.VALIDATION('额度需在 0-999')
    out.daily_quota = q
  }
  if (payload.banned !== undefined) {
    out.banned = Boolean(payload.banned)
  }
  if (Object.keys(out).length === 0) throw E.VALIDATION('没有可更新的字段')
  return out
}

module.exports = async function userRoutes(fastify) {
  fastify.get('/users', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const keyword = String(request.query && request.query.keyword || '').trim().slice(0, 40)
    const params = []
    let where = ''
    if (keyword) {
      params.push(`%${keyword}%`)
      where = `WHERE nickname ILIKE $1 OR owner_id ILIKE $1`
    }
    params.push(100)
    const { rows } = await db.query(
      `SELECT * FROM user_profiles ${where} ORDER BY created_at DESC, id DESC LIMIT $${params.length}`,
      params
    )

    // 带上 is_super，前端据此把超级管理员渲染成不可操作的行
    const data = rows.map(function (row) {
      return Object.assign({}, row, {
        is_super: config.adminOpenids.includes(row.owner_id),
        is_me: row.owner_id === request.openid,
      })
    })
    return reply.send(fastify.ok(data))
  })

  // 统一设置：把所有普通用户（role='user'，不含超级管理员）的每日额度覆盖为同一值，
  // 同时更新 app_settings.default_quota，使未来新注册用户也沿用该默认值。
  fastify.post('/users/batch-quota', { preHandler: fastify.requireSuperAdmin }, async (request, reply) => {
    const body = request.body || {}
    const quota = Number(body.quota)
    if (!Number.isInteger(quota) || quota < 0 || quota > 999) {
      throw E.VALIDATION('额度需为 0-999 的整数')
    }

    // 覆盖所有普通用户（排除 ADMIN_OPENIDS 里的超级管理员）
    const adminList = (config.adminOpenids || []).map(function (id) {
      return String(id)
    })
    const { rowCount } = await db.query(
      `UPDATE user_profiles SET daily_quota = $1
       WHERE role = 'user' AND NOT (owner_id = ANY($2::text[]))`,
      [quota, adminList]
    )

    // 同步全局默认值，新用户建档时沿用
    const { rows: srows } = await db.query(
      `INSERT INTO app_settings (id, default_quota)
       VALUES (1, $1)
       ON CONFLICT (id) DO UPDATE SET default_quota = $1, updated_at = now()
       RETURNING default_quota`,
      [quota]
    )

    const actor = oplog.actorOf(request)
    oplog.log({
      actorId: actor.actorId, actorName: actor.actorName,
      action: 'set_all_quota',
      target: '全部普通用户',
      detail: `统一设为 ${quota} 次/天`,
      meta: { quota: quota, affected: rowCount },
    })

    return reply.send(fastify.ok({ quota: quota, affected: rowCount, default_quota: srows[0].default_quota }))
  })

  // 删除用户：清理其点歌记录、歌手歌单、支付订单；操作日志保留（仅置空操作人引用）。
  // 仅普通用户可删，超级管理员 / 自己不可删。
  fastify.delete('/users/:id', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const id = pickInt(request.params.id)
    if (!id) throw E.VALIDATION('id 无效')

    const { rows: targetRows } = await db.query(
      'SELECT id, owner_id, nickname, role FROM user_profiles WHERE id = $1',
      [id]
    )
    const target = targetRows[0]
    if (!target) throw E.NOT_FOUND()

    const targetIsSuper = config.adminOpenids.includes(target.owner_id)
    const isSelf = target.owner_id === request.openid

    if (targetIsSuper) throw E.PROTECTED('超级管理员不可操作')
    if (isSelf) throw E.VALIDATION('不能删除自己的账号')

    const targetName = target.nickname || target.owner_id

    // 用事务保证要么全删、要么全留
    await db.tx(async (tx) => {
      // 先清关联数据（这些表用 owner_id/singer_id 文本引用，无外键级联，需手动删）
      await tx.query('DELETE FROM queue_items WHERE owner_id = $1 OR singer_id = $1', [target.owner_id])
      await tx.query('DELETE FROM singer_songs WHERE singer_id = $1', [target.owner_id])
      await tx.query('DELETE FROM pay_orders WHERE owner_id = $1', [target.owner_id])
      // 操作日志留痕：只把该用户作为「操作人」的记录置空 actor，不删日志本身
      await tx.query('UPDATE operation_logs SET actor_id = NULL WHERE actor_id = $1', [target.owner_id])
      // 最后删用户档案
      await tx.query('DELETE FROM user_profiles WHERE id = $1', [id])
    })

    const actor = oplog.actorOf(request)
    oplog.log({
      actorId: actor.actorId, actorName: actor.actorName,
      action: 'delete_user',
      target: targetName,
      detail: '删除用户及关联数据',
      meta: { targetId: target.owner_id },
    })

    return reply.send(fastify.ok({ deleted: true, id: id }))
  })

  fastify.mutate('/users/:id', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const id = pickInt(request.params.id)
    if (!id) throw E.VALIDATION('id 无效')

    const { rows: targetRows } = await db.query(
      'SELECT id, owner_id, role, banned FROM user_profiles WHERE id = $1',
      [id]
    )
    const target = targetRows[0]
    if (!target) throw E.NOT_FOUND()

    const payload = sanitizeUserPatch(request.body || {})
    const targetIsSuper = config.adminOpenids.includes(target.owner_id)
    // 用 owner_id 比对，比 id 更可靠（不依赖前端传的 id 与当前档案是否同一份）
    const isSelf = target.owner_id === request.openid

    // ① 超级管理员：权限来自环境变量，界面上一律不可改。
    //    （包括他自己。要调整就走服务器改 ADMIN_OPENIDS。）
    if (targetIsSuper) {
      throw E.PROTECTED('超级管理员不可操作')
    }

    // ② 自己：不能限制自己点歌、不能撤销自己的管理员身份。
    //    一旦写进库，requireAdmin 会立刻把自己的管理台锁死（实际踩过这个坑）。
    if (isSelf) {
      if (payload.banned === true) throw E.VALIDATION('不能限制自己点歌')
      if (payload.role === 'user') throw E.VALIDATION('不能撤销自己的管理员身份')
    }

    // ③ 其余情况（管理员之间互相调整）允许放行

    const cols = Object.keys(payload)
    const values = cols.map((c) => payload[c])
    values.push(id)
    const sets = cols.map((c, i) => `${c} = $${i + 1}`)

    const { rows } = await db.query(
      `UPDATE user_profiles SET ${sets.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values
    )
    if (!rows[0]) throw E.NOT_FOUND()

    // 改了昵称就同步队列里的点唱人显示名，避免历史记录还是旧名字
    if (payload.nickname) {
      await db.query(
        `UPDATE queue_items SET owner_name = $1 WHERE owner_id = $2`,
        [payload.nickname, rows[0].owner_id]
      )
    }

    // 记操作日志（加/移除管理员、限制点歌、调整额度都从这里过）
    const actor = oplog.actorOf(request)
    const targetName = rows[0].nickname || rows[0].owner_id
    if (payload.role !== undefined) {
      oplog.log({
        actorId: actor.actorId, actorName: actor.actorName,
        action: payload.role === 'admin' ? 'promote_admin' : 'demote_admin',
        target: targetName, meta: { targetId: rows[0].owner_id },
      })
    }
    if (payload.banned !== undefined) {
      oplog.log({
        actorId: actor.actorId, actorName: actor.actorName,
        action: payload.banned ? 'ban_user' : 'unban_user',
        target: targetName, meta: { targetId: rows[0].owner_id },
      })
    }
    if (payload.daily_quota !== undefined) {
      oplog.log({
        actorId: actor.actorId, actorName: actor.actorName,
        action: 'set_quota', target: targetName,
        detail: `设为 ${payload.daily_quota} 次/天`, meta: { targetId: rows[0].owner_id, quota: payload.daily_quota },
      })
    }

    return reply.send(fastify.ok(rows[0]))
  })
}
