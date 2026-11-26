'use strict'

const { buildApp } = require('./app')
const config = require('./config')
const db = require('./db')
const { ensureSchema } = require('./schema-guard')

async function main() {
  const app = buildApp()

  // 先补表结构再对外服务：老库缺列时不会等到第一个请求才炸
  await ensureSchema(app.log)

  try {
    await app.listen({ port: config.port, host: config.host })
    app.log.info(`karaoke-server 已启动 http://${config.host}:${config.port}`)
  } catch (err) {
    app.log.error(err, '启动失败')
    process.exit(1)
  }

  let closing = false
  const shutdown = async (signal) => {
    if (closing) return
    closing = true
    app.log.info(`${signal} 收到，开始优雅退出`)
    try {
      await app.close()
      await db.close()
      process.exit(0)
    } catch (err) {
      app.log.error(err, '退出时出错')
      process.exit(1)
    }
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('unhandledRejection', (err) => {
    app.log.error({ err }, 'unhandledRejection')
  })
}

main()
