'use strict'

/**
 * 操作日志：把「谁在什么时候做了什么」记进 operation_logs 表。
 *
 * 记录失败绝不影响主流程（日志是旁路，不能因为日志表挂了就把点歌也拖垮），
 * 所以这里吞掉所有异常，只打一行 warn。
 */

const db = require('./db')

/**
 * 写一条操作日志（fire-and-forget，不阻塞主流程）。
 * @param {object} entry
 * @param {string} [entry.actorId]   操作人 openid
 * @param {string} [entry.actorName] 操作人昵称快照
 * @param {string} entry.action      动作标识（enqueue / cancel / delete_song / promote_admin ...）
 * @param {string} [entry.target]    作用对象描述
 * @param {string} [entry.detail]    补充说明
 * @param {object} [entry.meta]      结构化信息（可筛选）
 */
function log(entry) {
  const e = entry || {}
  // 用独立连接池外的简单查询；失败静默
  db.query(
    `INSERT INTO operation_logs (actor_id, actor_name, action, target, detail, meta)
     VALUES ($1, $2, $3, $4, $5, COALESCE($6::jsonb, '{}'::jsonb))`,
    [
      e.actorId ? String(e.actorId).slice(0, 128) : null,
      e.actorName ? String(e.actorName).slice(0, 80) : null,
      String(e.action || 'unknown').slice(0, 64),
      e.target ? String(e.target).slice(0, 200) : null,
      e.detail ? String(e.detail).slice(0, 500) : null,
      e.meta ? JSON.stringify(e.meta) : null,
    ]
  ).catch((err) => {
    // 旁路日志，失败不致命，只告警
    try {
      console.warn('[oplog] 写日志失败:', err.message)
    } catch (_) {}
  })
}

/**
 * 从 request 里取操作人信息，拼成日志需要的字段。
 */
function actorOf(request) {
  const profile = (request && request.profile) || {}
  const openid = (request && request.openid) || ''
  return {
    actorId: openid || null,
    actorName: profile.nickname || null,
  }
}

module.exports = { log, actorOf }
