'use strict'

/**
 * 付费点歌的订单与入队逻辑。
 *
 * 一笔 pay_orders 对应一次点歌：
 *   1. 点歌时超出免费额度 → 建单（pending）+ 调微信下单拿 payParams
 *   2. 小程序 wx.requestPayment 拉起收银台
 *   3. 支付成功 → 微信回调 /pay/notify（或客户端主动确认 /pay/orders/:no/confirm）
 *      → 订单置 paid → 用订单里的 payload 入队（幂等，只会入一次）
 */

const crypto = require('crypto')
const db = require('./db')
const wxpay = require('./wxpay')
const enqueue = require('./enqueue')
const { E } = require('./errors')

/** 商户订单号：KY + 毫秒时间戳 + 8 位随机，23 位，符合微信 ≤32 位要求 */
function newOutTradeNo() {
  return 'KY' + Date.now().toString() + crypto.randomBytes(4).toString('hex').toUpperCase()
}

async function getOrder(outTradeNo) {
  const { rows } = await db.query('SELECT * FROM pay_orders WHERE out_trade_no = $1', [outTradeNo])
  return rows[0] || null
}

/** 建单并下单，返回 { order, payParams } */
async function createOrder({ ownerId, amountFen, payload }) {
  if (!Number.isInteger(amountFen) || amountFen <= 0) {
    throw E.VALIDATION('支付金额不正确')
  }
  if (!wxpay.isReady()) {
    throw E.PAY_NOT_CONFIGURED('管理员尚未配置微信支付，请联系现场工作人员')
  }

  const outTradeNo = newOutTradeNo()
  const { rows } = await db.query(
    `INSERT INTO pay_orders (out_trade_no, owner_id, amount_fen, payload)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [outTradeNo, ownerId, amountFen, JSON.stringify(payload || {})]
  )
  const order = rows[0]

  let payParams
  try {
    payParams = await wxpay.createJsapiPayment({
      outTradeNo,
      description: payload && payload.title ? `点歌《${payload.title}》` : '点歌',
      amountFen,
      openid: ownerId,
    })
  } catch (err) {
    await db.query(
      `UPDATE pay_orders SET status = 'failed', updated_at = now() WHERE id = $1`,
      [order.id]
    )
    console.error('[pay] 微信下单失败', outTradeNo, err.message)
    throw E.PAY_FAILED('微信支付下单失败，请稍后重试')
  }

  return { order, payParams }
}

/** 标记已支付（幂等：已经是 paid 就原样返回） */
async function markPaid(outTradeNo, transactionId) {
  const { rows } = await db.query(
    `UPDATE pay_orders
        SET status = 'paid',
            transaction_id = COALESCE($2, transaction_id),
            paid_at = COALESCE(paid_at, now()),
            updated_at = now()
      WHERE out_trade_no = $1 AND status = 'pending'
      RETURNING *`,
    [outTradeNo, transactionId || null]
  )
  if (rows[0]) return rows[0]
  return getOrder(outTradeNo)
}

/**
 * 已支付的订单入队（幂等：queue_item_id 已存在就直接返回）
 * 已付款的这单不再校验队列上限/每日额度，避免「付了钱进不去」。
 */
async function enqueueOrder(outTradeNo) {
  return db.tx(async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM pay_orders WHERE out_trade_no = $1 FOR UPDATE',
      [outTradeNo]
    )
    const order = rows[0]
    if (!order) throw E.NOT_FOUND()

    if (order.queue_item_id) {
      const { rows: itemRows } = await client.query('SELECT * FROM queue_items WHERE id = $1', [
        order.queue_item_id,
      ])
      return { order, item: itemRows[0] || null, duplicate: true }
    }
    if (order.status !== 'paid') {
      return { order, item: null, duplicate: false }
    }

    const payload = order.payload || {}
    const { rows: profRows } = await client.query(
      'SELECT nickname FROM user_profiles WHERE owner_id = $1',
      [order.owner_id]
    )

    const item = await enqueue.insertItem(client, {
      songId: payload.songId,
      title: payload.title || '未命名歌曲',
      artist: payload.artist,
      ownerId: order.owner_id,
      ownerName: (profRows[0] && profRows[0].nickname) || payload.ownerName,
      remark: payload.remark,
      isManual: payload.isManual,
      sourceId: payload.sourceId,
      singerId: payload.singerId,
      singerName: payload.singerName,
      singerMissing: payload.singerMissing,
      paidFen: order.amount_fen,
    })
    const position = await enqueue.positionOf(client, item)

    await client.query(
      'UPDATE pay_orders SET queue_item_id = $1, updated_at = now() WHERE id = $2',
      [item.id, order.id]
    )

    return { order: { ...order, queue_item_id: item.id }, item, position, duplicate: false }
  })
}

/** 主动查单：已支付则立即入队，返回 { paid, item, position } */
async function syncOrder(outTradeNo) {
  const order = await getOrder(outTradeNo)
  if (!order) throw E.NOT_FOUND()
  if (!wxpay.isReady()) throw E.PAY_NOT_CONFIGURED('微信支付未配置')

  let remote = null
  try {
    remote = await wxpay.queryByOutTradeNo(outTradeNo)
  } catch (err) {
    // 订单刚创建时微信侧可能还查不到，按未支付处理
    console.warn('[pay] 查单失败', outTradeNo, err.message)
  }

  const state = remote && remote.trade_state
  if (state === 'SUCCESS') {
    await markPaid(outTradeNo, remote.transaction_id)
    const result = await enqueueOrder(outTradeNo)
    return {
      paid: true,
      item: result.item,
      position: result.position,
      outTradeNo,
    }
  }
  if (state === 'CLOSED' || state === 'PAYERROR' || state === 'REVOKED') {
    await db.query(
      `UPDATE pay_orders SET status = 'closed', updated_at = now()
       WHERE out_trade_no = $1 AND status = 'pending'`,
      [outTradeNo]
    )
    return { paid: false, state, outTradeNo }
  }
  return { paid: false, state: state || 'NOTPAY', outTradeNo }
}

/** 处理微信支付回调（已验签解密后的明文） */
async function handlePaidNotify(plain) {
  const outTradeNo = plain && plain.out_trade_no
  if (!outTradeNo) throw new Error('回调缺少 out_trade_no')

  const order = await getOrder(outTradeNo)
  if (!order) throw new Error('订单不存在: ' + outTradeNo)

  // 金额校验：防止伪造金额的回调（虽然已验签，双保险）
  const total = plain.amount && plain.amount.total
  if (Number(total) !== Number(order.amount_fen)) {
    throw new Error(`回调金额不一致 ${total} != ${order.amount_fen}`)
  }

  await markPaid(outTradeNo, plain.transaction_id)
  await enqueueOrder(outTradeNo)
  return outTradeNo
}

module.exports = { newOutTradeNo, createOrder, markPaid, enqueueOrder, syncOrder, handlePaidNotify, getOrder }
