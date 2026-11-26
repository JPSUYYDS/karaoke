'use strict'

/**
 * 启动自检：不需要数据库，验证应用能否装配成功、路由与鉴权是否生效。
 * 用法：npm run check
 */

// 自检运行在非生产模式，跳过 ADMIN_OPENIDS/JWT 的强校验
process.env.NODE_ENV = 'test'

const { buildApp } = require('../src/app')

const CASES = [
  { method: 'GET', url: '/health', expect: 200, note: '健康检查' },
  { method: 'GET', url: '/api/me', expect: 401, note: '未登录访问受保护接口' },
  { method: 'POST', url: '/api/auth/wechat', payload: {}, expect: 400, note: '登录参数校验' },
  { method: 'GET', url: '/api/songs', expect: 500, note: '曲库接口（无数据库时应为 500，而非崩进程）' },
  { method: 'GET', url: '/api/search/online', expect: 400, note: '在线搜索缺关键词' },
  { method: 'GET', url: '/api/unknown', expect: 404, note: '未知路由' },
]

async function main() {
  const app = buildApp()
  await app.ready()

  let failed = 0
  for (const c of CASES) {
    const res = await app.inject({ method: c.method, url: c.url, payload: c.payload })
    const pass = res.statusCode === c.expect
    if (!pass) failed++
    console.log(
      `${pass ? 'PASS' : 'FAIL'}  ${c.method.padEnd(5)} ${c.url.padEnd(24)} ` +
        `期望 ${c.expect} 实际 ${res.statusCode}  — ${c.note}`
    )
  }

  const routes = app.printRoutes({ commonPrefix: false })
  console.log('\n已注册路由:\n' + routes)

  await app.close()
  console.log(failed === 0 ? '\n全部自检通过' : `\n${failed} 项未通过`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error('自检异常:', err)
  process.exit(1)
})
