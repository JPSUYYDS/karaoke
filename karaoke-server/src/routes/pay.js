'use strict'

const db = require('../db')
const wxpay = require('../wxpay')
const pay = require('../pay-service')
const { E } = require('../errors')

module.exports = async function payRoutes(fastify) {
  /**
   * 支付结果确认：小程序 wx.requestPayment 成功后调用。
   * 不信任客户端，一律回微信查单，查到 SUCCESS 才入队。
   */
  fastify.post(
    '/pay/orders/:outTradeNo/confirm',
    { preHandler: fastify.authenticate },
    async (request, reply) => {
      const outTradeNo = String(request.params.outTradeNo || '').trim()
      if (!/^[A-Za-z0-9]{6,32}$/.test(outTradeNo)) throw E.VALIDATION('订单号非法')

      const order = await pay.getOrder(outTradeNo)
      if (!order) throw E.NOT_FOUND()
      if (order.owner_id !== request.openid) throw E.FORBIDDEN()

      const result = await pay.syncOrder(outTradeNo)
      return reply.send(fastify.ok(result))
    }
  )

  /** 我的订单（点歌记录里的支付记录，便于和用户对账） */
  fastify.get('/pay/orders', { preHandler: fastify.authenticate }, async (request, reply) => {
    const { rows } = await db.query(
      `SELECT out_trade_no, amount_fen, status, paid_at, queue_item_id, payload->>'title' AS title,
              created_at
       FROM pay_orders
       WHERE owner_id = $1
       ORDER BY created_at DESC
       LIMIT 30`,
      [request.openid]
    )
    return reply.send(fastify.ok(rows))
  })

  /**
   * 微信支付回调。必须是公开接口（微信服务器调用），靠验签保证真实性。
   * 返回格式固定为 { code: 'SUCCESS' } / { code: 'FAIL', message }
   */
  fastify.post('/pay/notify', async (request, reply) => {
    const rawBody = request.rawBody || ''
    if (!wxpay.verifyNotify(request.headers, rawBody)) {
      request.log.warn('支付回调验签失败')
      return reply.status(401).send({ code: 'FAIL', message: '验签失败' })
    }

    const body = request.body || {}
    if (body.event_type !== 'TRANSACTION.SUCCESS') {
      // 其他事件（如退款）先确认收到，避免微信重试
      return reply.send({ code: 'SUCCESS', message: '成功' })
    }

    try {
      const plain = wxpay.decryptResource(body.resource || {})
      const outTradeNo = await pay.handlePaidNotify(plain)
      request.log.info({ outTradeNo }, '支付回调已处理并入队')
      return reply.send({ code: 'SUCCESS', message: '成功' })
    } catch (err) {
      request.log.error({ err }, '支付回调处理失败')
      return reply.status(500).send({ code: 'FAIL', message: '处理失败' })
    }
  })
}
