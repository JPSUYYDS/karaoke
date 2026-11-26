'use strict'

const db = require('../db')
const { E } = require('../errors')

// 动作 → 中文标签（前端也会映射，这里兜底）
const ACTION_LABELS = {
  enqueue: '点歌',
  enqueue_manual: '手动点歌',
  cancel: '取消点歌',
  requeue: '再唱一遍',
  advance: '切歌',
  delete_song: '删除歌曲',
  create_song: '新增歌曲',
  update_song: '编辑歌曲',
  promote_admin: '添加管理员',
  demote_admin: '移除管理员',
  ban_user: '限制点歌',
  unban_user: '解除限制',
  set_quota: '调整每日额度',
  set_all_quota: '统一设置每日额度',
  delete_user: '删除用户',
  pin_item: '置顶歌曲',
  unpin_item: '取消置顶',
  clear_queue: '清空队列',
  remove_queue: '移除队列',
  set_status: '修改队列状态',
  update_notice: '编辑公告',
  update_settings: '修改设置',
  add_singer_song: '添加歌单歌曲',
  remove_singer_song: '移除歌单歌曲',
  clear_singer_song: '清空歌单',
  login: '登录',
}

module.exports = async function logRoutes(fastify) {
  // 动作清单（前端筛选下拉用）
  fastify.get('/logs/actions', { preHandler: fastify.requireSuperAdmin }, async (request, reply) => {
    return reply.send(fastify.ok(ACTION_LABELS))
  })

  // 操作日志列表：支持 keyword 搜索 + action 筛选 + 分页
  fastify.get('/logs', { preHandler: fastify.requireSuperAdmin }, async (request, reply) => {
    const q = request.query || {}
    const keyword = String(q.keyword || '').trim().slice(0, 40)
    const action = String(q.action || '').trim().slice(0, 64)
    const page = Math.max(1, parseInt(q.page, 10) || 1)
    const pageSize = Math.min(Math.max(1, parseInt(q.pageSize, 10) || 30), 100)
    const offset = (page - 1) * pageSize

    const where = []
    const params = []
    if (keyword) {
      params.push(`%${keyword}%`)
      where.push(`(target ILIKE $${params.length} OR detail ILIKE $${params.length} OR actor_name ILIKE $${params.length})`)
    }
    if (action) {
      params.push(action)
      where.push(`action = $${params.length}`)
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''

    const { rows } = await db.query(
      `SELECT id, actor_id, actor_name, action, target, detail, meta, created_at
       FROM operation_logs ${whereSql}
       ORDER BY created_at DESC, id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, offset]
    )

    const { rows: countRows } = await db.query(
      `SELECT count(*)::int AS count FROM operation_logs ${whereSql}`,
      params
    )

    return reply.send(
      fastify.ok({
        items: rows.map((row) => ({
          id: row.id,
          actorId: row.actor_id,
          actorName: row.actor_name || '系统',
          action: row.action,
          actionLabel: ACTION_LABELS[row.action] || row.action,
          target: row.target || '',
          detail: row.detail || '',
          meta: row.meta || {},
          createdAt: row.created_at,
        })),
        total: countRows[0].count,
        page,
        pageSize,
      })
    )
  })
}
