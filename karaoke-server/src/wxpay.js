'use strict'

/**
 * 微信支付 API v3（JSAPI）最小实现，只用 Node 自带 crypto，不引第三方 SDK。
 *
 * 需要的配置（见 .env.example）：
 *   WXPAY_MCHID            商户号
 *   WXPAY_SERIAL_NO        商户 API 证书序列号
 *   WXPAY_PRIVATE_KEY      商户 API 私钥 PEM（或 WXPAY_PRIVATE_KEY_PATH）
 *   WXPAY_API_V3_KEY       APIv3 密钥（32 位）
 *   WXPAY_NOTIFY_URL       支付回调地址（公网 HTTPS）
 *   WXPAY_PUBLIC_KEY(_PATH) 微信支付公钥 / 平台证书，用于回调验签
 */

const fs = require('fs')
const crypto = require('crypto')
const config = require('./config')

const API_BASE = 'https://api.mch.weixin.qq.com'
const TIMEOUT = 10_000

function readPem(inline, filePath) {
  if (inline) return inline.replace(/\\n/g, '\n').trim()
  if (filePath) {
    try {
      return fs.readFileSync(filePath, 'utf8').trim()
    } catch (err) {
      console.error('[wxpay] 读取证书失败', filePath, err.message)
      return ''
    }
  }
  return ''
}

function privateKey() {
  return readPem(config.wxpayPrivateKey, config.wxpayPrivateKeyPath)
}

function platformPublicKey() {
  return readPem(config.wxpayPublicKey, config.wxpayPublicKeyPath)
}

/** 配置是否齐全，不全时收费功能会明确提示而不是 500 */
function isReady() {
  return Boolean(
    config.wxAppId &&
      config.wxpayMchId &&
      config.wxpaySerialNo &&
      privateKey() &&
      config.wxpayApiV3Key &&
      config.wxpayNotifyUrl
  )
}

/** 缺哪些配置，管理端提示用 */
function missingConfig() {
  const missing = []
  if (!config.wxAppId) missing.push('WX_APPID')
  if (!config.wxpayMchId) missing.push('WXPAY_MCHID')
  if (!config.wxpaySerialNo) missing.push('WXPAY_SERIAL_NO')
  if (!privateKey()) missing.push('WXPAY_PRIVATE_KEY')
  if (!config.wxpayApiV3Key) missing.push('WXPAY_API_V3_KEY')
  if (!config.wxpayNotifyUrl) missing.push('WXPAY_NOTIFY_URL')
  return missing
}

function nonce() {
  return crypto.randomBytes(16).toString('hex')
}

function rsaSign(message) {
  return crypto.createSign('RSA-SHA256').update(message).sign(privateKey(), 'base64')
}

function authHeader(method, urlPath, bodyText) {
  const timestamp = Math.floor(Date.now() / 1000).toString()
  const nonceStr = nonce()
  const message = `${method}\n${urlPath}\n${timestamp}\n${nonceStr}\n${bodyText || ''}\n`
  const signature = rsaSign(message)
  return (
    'WECHATPAY2-SHA256-RSA2048 ' +
    `mchid="${config.wxpayMchId}",` +
    `nonce_str="${nonceStr}",` +
    `signature="${signature}",` +
    `timestamp="${timestamp}",` +
    `serial_no="${config.wxpaySerialNo}"`
  )
}

async function call(method, urlPath, bodyObj) {
  const bodyText = bodyObj ? JSON.stringify(bodyObj) : ''
  const res = await fetch(API_BASE + urlPath, {
    method,
    headers: {
      Authorization: authHeader(method, urlPath, bodyText),
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'karaoke-server',
    },
    body: method === 'GET' ? undefined : bodyText,
    signal: AbortSignal.timeout(TIMEOUT),
  })

  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch (_) {
    /* 非 JSON，交给下面统一报错 */
  }

  if (!res.ok) {
    const err = new Error((data && data.message) || `微信支付返回 ${res.status}`)
    err.httpStatus = res.status
    err.wxCode = data && data.code
    throw err
  }
  return data
}

/** 统一下单（JSAPI），返回小程序 wx.requestPayment 需要的参数 */
async function createJsapiPayment({ outTradeNo, description, amountFen, openid }) {
  const data = await call('POST', '/v3/pay/transactions/jsapi', {
    appid: config.wxAppId,
    mchid: config.wxpayMchId,
    description: String(description || '点歌').slice(0, 120),
    out_trade_no: outTradeNo,
    notify_url: config.wxpayNotifyUrl,
    amount: { total: amountFen, currency: 'CNY' },
    payer: { openid },
  })

  const prepayId = data && data.prepay_id
  if (!prepayId) throw new Error('微信支付未返回 prepay_id')

  const timeStamp = Math.floor(Date.now() / 1000).toString()
  const nonceStr = nonce()
  const pkg = 'prepay_id=' + prepayId
  const paySign = rsaSign(`${config.wxAppId}\n${timeStamp}\n${nonceStr}\n${pkg}\n`)

  return { timeStamp, nonceStr, package: pkg, signType: 'RSA', paySign }
}

/** 按商户订单号查单 */
async function queryByOutTradeNo(outTradeNo) {
  const urlPath = `/v3/pay/transactions/out-trade-no/${encodeURIComponent(
    outTradeNo
  )}?mchid=${encodeURIComponent(config.wxpayMchId)}`
  return call('GET', urlPath)
}

/** 回调验签：timestamp\nnonce\nbody\n */
function verifyNotify(headers, rawBody) {
  const timestamp = headers['wechatpay-timestamp']
  const nonceStr = headers['wechatpay-nonce']
  const signature = headers['wechatpay-signature']
  const key = platformPublicKey()

  if (!key) {
    console.error('[wxpay] 未配置 WXPAY_PUBLIC_KEY / WXPAY_PUBLIC_KEY_PATH，无法验签回调')
    return false
  }
  if (!timestamp || !nonceStr || !signature) return false

  // 5 分钟外的回调一律拒绝，防重放
  const skew = Math.abs(Date.now() / 1000 - Number(timestamp))
  if (!Number.isFinite(skew) || skew > 300) return false

  const message = `${timestamp}\n${nonceStr}\n${rawBody}\n`
  try {
    return crypto.createVerify('RSA-SHA256').update(message).verify(key, signature, 'base64')
  } catch (err) {
    console.error('[wxpay] 回调验签异常', err.message)
    return false
  }
}

/** 解密回调里的 resource（AES-256-GCM） */
function decryptResource(resource) {
  const key = Buffer.from(config.wxpayApiV3Key, 'utf8')
  if (key.length !== 32) throw new Error('WXPAY_API_V3_KEY 必须是 32 个字符')

  const nonceBuf = Buffer.from(resource.nonce, 'utf8')
  const data = Buffer.from(resource.ciphertext, 'base64')
  const authTag = data.subarray(data.length - 16)
  const payload = data.subarray(0, data.length - 16)

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonceBuf)
  decipher.setAuthTag(authTag)
  if (resource.associated_data) {
    decipher.setAAD(Buffer.from(resource.associated_data, 'utf8'))
  }
  const plain = Buffer.concat([decipher.update(payload), decipher.final()]).toString('utf8')
  return JSON.parse(plain)
}

module.exports = {
  isReady,
  missingConfig,
  createJsapiPayment,
  queryByOutTradeNo,
  verifyNotify,
  decryptResource,
  // 调试/自测用：暴露签名串构造，方便在本地用自己生成的密钥验证签名格式
  buildAuthorization: authHeader,
}
