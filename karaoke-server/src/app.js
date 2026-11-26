'use strict'

const Fastify = require('fastify')
const jwt = require('@fastify/jwt')
const cors = require('@fastify/cors')

const config = require('./config')
const { ApiError } = require('./errors')
const auth = require('./auth')

function buildApp() {
  const app = Fastify({
    logger: { level: config.isProd ? 'info' : 'debug' },
    trustProxy: true,
    bodyLimit: 256 * 1024,
  })

  // 支付回调需要原始报文做验签：解析 JSON 的同时留一份 rawBody
  app.addContentTypeParser('application/json', { parseAs: 'string' }, function (request, body, done) {
    request.rawBody = typeof body === 'string' ? body : ''
    if (!body) return done(null, {})
    try {
      done(null, JSON.parse(body))
    } catch (err) {
      err.statusCode = 400
      done(err, undefined)
    }
  })

  // 小程序走 wx.request，不受浏览器同源策略限制；CORS 主要给本地调试页面用
  app.register(cors, { origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',') })
  app.register(jwt, {
    secret: config.jwtSecret,
    sign: { expiresIn: config.jwtExpiresIn },
  })

  auth.decorate(app)

  // 小程序 wx.request 的 method 合法值里没有 PATCH
  // （官方文档只列 OPTIONS/GET/HEAD/POST/PUT/DELETE/TRACE/CONNECT），
  // 前端 utils/request.js 会把 PATCH 降级成 PUT 发出。这里统一注册 PUT + PATCH，
  // 路由代码用 fastify.mutate 代替 fastify.patch 即可，两种方法都能进。
  // 注意用 this.route（不能用 app.route），否则子插件的 prefix 会丢。
  app.decorate('mutate', function mutate(url, opts, handler) {
    return this.route(Object.assign({}, opts, { method: ['PATCH', 'PUT'], url: url, handler: handler }))
  })

  // 统一成功响应
  app.decorate('ok', function (data, extra) {
    return Object.assign({ ok: true, data: data === undefined ? null : data }, extra || {})
  })

  app.setErrorHandler(function (error, request, reply) {
    if (error instanceof ApiError) {
      if (error.status >= 500) request.log.error({ err: error }, error.code)
      return reply.status(error.status).send({
        ok: false,
        code: error.code,
        message: error.code,
        detail: error.detail || undefined,
      })
    }
    // JWT 校验失败等
    if (error.statusCode === 401) {
      return reply.status(401).send({ ok: false, code: 'NOT_AUTHENTICATED', message: 'NOT_AUTHENTICATED' })
    }
    if (error.statusCode === 400) {
      return reply.status(400).send({ ok: false, code: 'VALIDATION', message: 'VALIDATION' })
    }
    // 数据库约束冲突等
    request.log.error({ err: error }, 'unhandled error')
    return reply.status(500).send({ ok: false, code: 'SERVER_ERROR', message: 'SERVER_ERROR' })
  })

  app.setNotFoundHandler(function (request, reply) {
    reply.status(404).send({ ok: false, code: 'NOT_FOUND', message: 'NOT_FOUND' })
  })

  // 健康检查：不碰数据库，用于探活
  app.get('/health', async () => ({ ok: true, service: 'karaoke-server', ts: Date.now() }))

  // 数据库连通性检查
  app.get('/health/db', async (request, reply) => {
    try {
      const db = require('./db')
      const { rows } = await db.query('SELECT 1 AS ok')
      return { ok: rows[0].ok === 1 }
    } catch (err) {
      request.log.error({ err }, 'db health failed')
      return reply.status(503).send({ ok: false, code: 'DB_UNAVAILABLE', message: 'DB_UNAVAILABLE' })
    }
  })

  // 表结构自检：返回缺失的 表.列（部署后可以直接 curl 这个确认迁移有没有跑）
  app.get('/health/schema', async (request, reply) => {
    try {
      const { checkSchema } = require('./schema-guard')
      const missing = await checkSchema()
      return { ok: missing.length === 0, missing }
    } catch (err) {
      request.log.error({ err }, 'schema health failed')
      return reply.status(503).send({ ok: false, code: 'DB_UNAVAILABLE', message: 'DB_UNAVAILABLE' })
    }
  })

  app.register(require('./routes/auth'), { prefix: '/api' })
  app.register(require('./routes/songs'), { prefix: '/api' })
  app.register(require('./routes/queue'), { prefix: '/api' })
  app.register(require('./routes/search'), { prefix: '/api' })
  app.register(require('./routes/lyrics'), { prefix: '/api' })
  app.register(require('./routes/users'), { prefix: '/api' })
  app.register(require('./routes/singers'), { prefix: '/api' })
  app.register(require('./routes/settings'), { prefix: '/api' })
  app.register(require('./routes/logs'), { prefix: '/api' })
  app.register(require('./routes/upload'))

  return app
}

module.exports = { buildApp }
