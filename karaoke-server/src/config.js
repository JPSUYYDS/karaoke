'use strict'

const path = require('path')
require('dotenv').config({ path: path.join(__dirname, '..', '.env') })

function str(name, fallback) {
  const v = process.env[name]
  return v === undefined || v === '' ? fallback : v
}

function num(name, fallback) {
  const v = Number(process.env[name])
  return Number.isFinite(v) && v > 0 ? v : fallback
}

const nodeEnv = str('NODE_ENV', 'development')
const jwtSecret = str('JWT_SECRET', '')

if (nodeEnv === 'production' && jwtSecret.length < 16) {
  throw new Error('生产环境必须设置 JWT_SECRET（至少 16 位随机字符串）')
}

const adminOpenids = str('ADMIN_OPENIDS', '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

if (nodeEnv === 'production' && adminOpenids.length === 0) {
  throw new Error('生产环境必须设置 ADMIN_OPENIDS（超级管理员的微信 openid，逗号分隔）')
}

module.exports = {
  nodeEnv,
  isProd: nodeEnv === 'production',
  port: num('PORT', 3000),
  host: str('HOST', '0.0.0.0'),
  databaseUrl: str('DATABASE_URL', ''),
  dbPoolMax: num('DB_POOL_MAX', 10),
  jwtSecret: jwtSecret || 'dev-only-insecure-secret-change-me',
  jwtExpiresIn: str('JWT_EXPIRES_IN', '30d'),
  wxAppId: str('WX_APPID', ''),
  wxSecret: str('WX_SECRET', ''),
  quotaTimezone: str('QUOTA_TIMEZONE', 'Asia/Shanghai'),
  adminOpenids,
  corsOrigin: str('CORS_ORIGIN', '*'),

  // ---------- 微信支付（API v3 / JSAPI） ----------
  // 商户号
  wxpayMchId: str('WXPAY_MCHID', ''),
  // 商户 API 证书序列号（商户平台 → 账户中心 → API 安全）
  wxpaySerialNo: str('WXPAY_SERIAL_NO', ''),
  // 商户 API 私钥：直接写 PEM 内容（\n 会被还原），或给文件路径
  wxpayPrivateKey: str('WXPAY_PRIVATE_KEY', ''),
  wxpayPrivateKeyPath: str('WXPAY_PRIVATE_KEY_PATH', ''),
  // APIv3 密钥（32 位），用于解密回调报文
  wxpayApiV3Key: str('WXPAY_API_V3_KEY', ''),
  // 支付结果回调地址，必须是公网可访问的 HTTPS
  wxpayNotifyUrl: str('WXPAY_NOTIFY_URL', ''),
  // 微信支付公钥（新商户推荐，替代平台证书）或平台证书路径，用于回调验签
  wxpayPublicKey: str('WXPAY_PUBLIC_KEY', ''),
  wxpayPublicKeyPath: str('WXPAY_PUBLIC_KEY_PATH', ''),
  wxpayPublicKeyId: str('WXPAY_PUBLIC_KEY_ID', ''),
}
