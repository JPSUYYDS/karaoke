'use strict'

/**
 * 点歌的公共校验与入队逻辑。
 *
 * 计费规则（管理员在管理台设置）：
 *   - 免费模式（pay_enabled = false）：所有人免费，沿用每人每日 daily_quota 上限
 *   - 收费模式（pay_enabled = true）：
 *       每人每日前 free_quota 首免费 → 超出后每首 price_fen 分
 *       付费点歌不受 daily_quota 限制（也不占用免费额度，paid_fen > 0）
 *   - 超级管理员永远免费、不限次
 */

const config = require('./config')
const singerLib = require('./singer')
const { E } = require('./errors')

// 队列写操作的全局咨询锁：保证「队列上限」「切歌」这类跨用户判断不会并发穿透
const QUEUE_LOCK = 738291002

async function readSettings(client, forShare) {
  const { rows } = await client.query(
    `SELECT * FROM app_settings WHERE id = 1${forShare ? ' FOR SHARE' : ''}`
  )
  return rows[0] || null
}

async function countToday(client, ownerId) {
  const { rows } = await client.query(
    `SELECT
       count(*) FILTER (WHERE paid_fen = 0)::int AS free_used,
       count(*) FILTER (WHERE paid_fen > 0)::int AS paid_used,
       count(*)::int                             AS total
     FROM queue_items
     WHERE owner_id = $1
       AND status <> 'cancelled'
       AND created_at >= date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2`,
    [ownerId, config.quotaTimezone]
  )
  return rows[0]
}

/** 由设置 + 今日用量算出「这一首要不要付钱」 */
function quotaSnapshot(profile, settings, counts) {
  // app_settings 还没初始化时按免费模式兜底，不要让 /api/quota 直接 500
  const s = settings || { pay_enabled: false, price_fen: 0, free_quota: 0 }
  const isAdmin = profile.role === 'admin'
  // 纯免费模式：已去掉收费点歌，payEnabled 恒 false
  const payEnabled = false
  const priceFen = 0
  const freeQuota = 0
  const freeUsed = counts.free_used
  const freeLeft = 0
  const dailyQuota = Number(profile.daily_quota) || 0

  let mustPay = false
  let amountFen = 0
  let overQuota = false

  if (!isAdmin && counts.total >= dailyQuota) {
    overQuota = true
  }

  return {
    payEnabled,
    priceFen,
    freeQuota,
    freeUsed,
    freeLeft,
    paidUsed: counts.paid_used,
    usedToday: counts.total,
    dailyQuota,
    isAdmin,
    // 管理员不占额度、不走付费：前端据此显示「不限次数」并放开点歌按钮，
    // 否则界面会算出「剩余 0 次」把管理员自己拦住（后端本来就是放行的）
    unlimited: isAdmin,
    mustPay,
    amountFen,
    overQuota,
  }
}

/**
 * 点歌前的统一校验（必须在事务里调用）。
 * 返回 { profile, settings, quota }
 */
async function prepare(client, openid) {
  await client.query('SELECT pg_advisory_xact_lock($1)', [QUEUE_LOCK])

  // 锁住用户行，防止同一用户并发点歌把额度刷穿
  const { rows: profRows } = await client.query(
    `SELECT * FROM user_profiles WHERE owner_id = $1 FOR UPDATE`,
    [openid]
  )
  const profile = profRows[0]
  if (!profile) throw E.NO_PROFILE()
  if (profile.banned) throw E.BANNED()

  const settings = await readSettings(client, true)
  if (!settings || !settings.singing_enabled) throw E.CLOSED()

  const { rows: waitRows } = await client.query(
    `SELECT count(*)::int AS count FROM queue_items WHERE status IN ('waiting','singing')`
  )
  if (waitRows[0].count >= settings.queue_limit) throw E.QUEUE_FULL()

  const counts = await countToday(client, openid)
  const quota = quotaSnapshot(profile, settings, counts)
  if (quota.overQuota) throw E.QUOTA_EXCEEDED()

  return { profile, settings, quota }
}

/** 插入一条队列记录 */
async function insertItem(client, params) {
  const { rows } = await client.query(
    `INSERT INTO queue_items
       (song_id, title, artist, owner_id, owner_name, remark, is_manual, source_id,
        singer_id, singer_name, singer_missing, paid_fen)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING *`,
    [
      params.songId || null,
      params.title,
      params.artist || null,
      params.ownerId,
      params.ownerName || null,
      params.remark || null,
      Boolean(params.isManual),
      params.sourceId || null,
      params.singerId || null,
      params.singerName || null,
      Boolean(params.singerMissing),
      params.paidFen || 0,
    ]
  )
  return rows[0]
}

/**
 * 处理用户指定的演唱歌手（必须在事务里调用）。
 * 未指定 → 原样返回空值，保持「由现场安排」的旧行为。
 * 指定了但该歌手歌单没收录、且用户没有确认继续 → 抛 SINGER_NOT_READY。
 */
async function resolveRequestedSinger(client, params) {
  const singerId = String(params.singerId || '').trim().slice(0, 64)
  if (!singerId) {
    return { singerId: null, singerName: null, singerMissing: false }
  }

  const profile = await singerLib.resolveSinger(client, singerId)
  const known = await singerLib.knows(client, profile.owner_id, {
    songId: params.songId,
    sourceId: params.sourceId,
    title: params.title,
    artist: params.artist,
  })

  if (!known && !params.force) {
    throw E.SINGER_NOT_READY({
      singerId: profile.owner_id,
      singerName: profile.nickname || '该歌手',
      title: params.title,
    })
  }

  return {
    singerId: profile.owner_id,
    singerName: profile.nickname || '歌手',
    singerMissing: !known,
  }
}

/** 序号 = 排在它前面的待唱数量 + 1（与列表排序规则严格一致） */
async function positionOf(client, item) {
  const { rows } = await client.query(
    `SELECT count(*)::int AS count FROM queue_items
     WHERE status = 'waiting' AND id <> $1
       AND ( priority > $2
          OR (priority = $2 AND created_at < $3)
          OR (priority = $2 AND created_at = $3 AND id < $1) )`,
    [item.id, item.priority, item.created_at]
  )
  return rows[0].count + 1
}

/** 免费入队（含管理员、以及额度内的普通用户） */
async function enqueueFree(client, prepared, params) {
  const item = await insertItem(client, {
    ...params,
    ownerId: prepared.profile.owner_id,
    ownerName: prepared.profile.nickname,
    paidFen: 0,
  })
  const position = await positionOf(client, item)

  const counts = prepared.quota
  const remaining = counts.isAdmin
    ? -1
    : counts.payEnabled
      ? Math.max(0, counts.freeLeft - 1)
      : Math.max(0, counts.dailyQuota - counts.usedToday - 1)

  return { item, position, remaining, quota: { ...counts, freeLeft: remaining } }
}

module.exports = {
  QUEUE_LOCK,
  readSettings,
  countToday,
  quotaSnapshot,
  prepare,
  insertItem,
  positionOf,
  enqueueFree,
  resolveRequestedSinger,
}
