# 爱乐之朋 · 服务端

大厅点歌小程序的后端。Node.js + Fastify + PostgreSQL，Docker Compose 一键部署。

小程序端通过 HTTPS 调用本服务的 `/api/*`，登录用微信 `code2session`，鉴权用 JWT。

---

## 目录结构

```
karaoke-server/
├── src/
│   ├── server.js          启动入口（优雅退出）
│   ├── app.js             Fastify 装配：插件、错误处理、路由挂载
│   ├── config.js          环境变量集中读取
│   ├── db.js              pg 连接池 + 事务封装
│   ├── auth.js            微信登录、建档、JWT 装饰器
│   ├── errors.js          业务错误码
│   └── routes/
│       ├── auth.js        登录 / 建档 / 我的资料
│       ├── songs.js       曲库
│       ├── queue.js       点歌队列（核心业务）
│       ├── users.js       用户管理
│       └── settings.js    全局设置
├── db/
│   ├── schema.sql         建表（只含表与约束，不含索引）
│   ├── indexes.sql        查询索引（必须排在补列之后执行）
│   └── seed.sql           初始设置 + 20 首曲目
├── scripts/
│   ├── migrate.js         执行建表与初始数据
│   └── check.js           启动自检（不需要数据库）
├── deploy/nginx.conf.example
├── Dockerfile
├── docker-compose.yml
└── .env.example
```

---

## 一、本地跑起来

```bash
cd karaoke-server
cp .env.example .env          # 填 DATABASE_URL / JWT_SECRET / WX_APPID / WX_SECRET
npm install
npm run check                 # 自检：路由与鉴权是否正常，不需要数据库
npm run migrate               # 建表 + 灌初始数据（需要可用的 PostgreSQL）
npm run dev                   # http://127.0.0.1:3000
```

---

## 二、服务器部署（Docker Compose）

前置：服务器已装 Docker + Docker Compose，域名已解析到这台机器，HTTPS 证书已就绪。

```bash
# 1. 上传代码
scp -r karaoke-server user@your-server:/opt/karaoke-server

# 2. 配置环境变量
cd /opt/karaoke-server
cp .env.example .env
vim .env
```

`.env` 里必须改的 5 项：

| 变量                  | 说明                                           |
| ------------------- | -------------------------------------------- |
| `POSTGRES_PASSWORD` | 数据库密码，compose 会用                             |
| `DATABASE_URL`      | `postgres://karaoke:<同一个密码>@db:5432/karaoke` |
| `JWT_SECRET`        | `openssl rand -hex 32` 生成                    |
| `WX_APPID`          | 小程序 AppID                                    |
| `WX_SECRET`         | 小程序 AppSecret（**不要提交到 Git**）                 |

> **国内网络：镜像拉不动（卡在 `FROM node:22-alpine`，某个层 0B 走几分钟）**
>
> 两个办法，任选一个：
>
> **A. 给 Docker 配镜像加速器（推荐，一次配置长期有效）**
>
> ```bash
> sudo mkdir -p /etc/docker
> sudo tee /etc/docker/daemon.json >/dev/null <<'EOF'
> {
>   "registry-mirrors": [
>     "https://docker.m.daocloud.io",
>     "https://docker.1ms.run"
>   ]
> }
> EOF
> sudo systemctl daemon-reload && sudo systemctl restart docker
> ```

|   |   |
| - | - |

|   |   |
| - | - |

> docker info | grep -A3 "Registry Mirrors"   # 确认生效
>
> ````
>
> **B. 直接在 `.env` 里换成镜像站地址**（不想动 Docker 全局配置时用）
> ```bash
> NODE_IMAGE=docker.m.daocloud.io/library/node:22-alpine
> POSTGRES_IMAGE=docker.m.daocloud.io/library/postgres:16-alpine
> ````
>
> 改完 `docker compose up -d --build` 即可，Dockerfile 和 compose 都已经支持这两个变量。
>
> 注意：镜像加速器只管拉镜像；`npm ci` 走的是 npm 源，Dockerfile 里默认已切到  
> `registry.npmmirror.com`，需要换源就设 `NPM_REGISTRY`。

```bash
# 3. 启动数据库 + API
docker compose up -d --build

# 4. 建表与初始数据（一次性）
docker compose run --rm migrate

# 5. 验证
curl -k https://api.yourdomain.com/health
curl -k https://api.yourdomain.com/health/schema    # → {"ok":true,"missing":[]}
# → {"ok":true,"service":"karaoke-server","ts":...}
```

> **升级已有部署不需要 `docker compose down`，也不需要 `build --no-cache`。**
> 这两个动作只重建 API 镜像，**完全不碰数据库数据**（pgdata 是宿主机 bind mount，
> 连 `down -v` 都删不掉），对表结构问题一点帮助都没有。
>
> 建表补列由服务启动时自愈（`src/schema-guard.js`：先补列 → 再建表 → 最后建索引），
> 所以升级只有两步：
>
> ```bash
> docker compose build api && docker compose up -d api
> curl -s https://你的域名/health/schema      # {"ok":true,"missing":[]}
> ```
>
> 只有真要**清空数据重来**时才需要动数据库，见「十一、数据库维护」。

API 只监听 `127.0.0.1:3000`，对外统一走 Nginx：

```bash
# 6. 反向代理
sudo cp deploy/nginx.conf.example /etc/nginx/conf.d/karaoke-api.conf
sudo vim /etc/nginx/conf.d/karaoke-api.conf   # 改域名和证书路径
sudo nginx -t && sudo systemctl reload nginx
```

> 不想用 Docker：`npm ci --omit=dev` 后 `pm2 start src/server.js --name karaoke-api`，  
> 再把 Nginx 的 `proxy_pass` 指到 3000 即可。

---

## 三、微信后台要配的三件事

1. **request 合法域名**  
   微信公众平台 → 开发 → 开发管理 → 开发设置 → 服务器域名 →  
   把 `https://api.yourdomain.com` 填进 **request 合法域名**（必须 HTTPS、已备案、不能带路径）。
2. **小程序 AppID**  
   把 `karaoke/project.config.json` 里的 `"appid": "touristappid"` 换成你的真实 AppID。
3. **服务端地址**  
   改 `karaoke/utils/config.js` 里的 `BASE_URL`，结尾不要带斜杠。

> 本地调试可在微信开发者工具勾选「不校验合法域名」，但真机预览和发布必须完成第 1 步。

---

## 四、接口清单

全部返回 `{ ok: true, data, count? }` 或 `{ ok: false, code, message }`。  
除公开接口外都需要请求头 `Authorization: Bearer <token>`。

> **关于表格里的 PATCH**：小程序 `wx.request` 的 `method` 合法值只有
> `OPTIONS/GET/HEAD/POST/PUT/DELETE/TRACE/CONNECT`，**不支持 PATCH**（传了会直接 fail，
> 表现为「点了没反应」）。所以这些接口服务端同时注册了 `PUT`，小程序端由
> `utils/request.js` 把 PATCH 自动降级成 PUT 发送。用 curl 调试时两种方法都可以。

### 登录与资料

| 方法   | 路径                    | 权限 | 说明                                |
| ---- | --------------------- | -- | --------------------------------- |
| POST | `/api/auth/wechat`    | 公开 | `{ code }` → `{ token, profile }` |
| POST | `/api/auth/logout`    | 登录 | 无状态，客户端删 token 即可                 |
| POST | `/api/profile/ensure` | 登录 | 建档 / 刷新档案，返回 profile              |
| GET  | `/api/me`             | 登录 | 当前用户档案                            |

### 曲库

| 方法     | 路径                                     | 权限  | 说明             |
| ------ | -------------------------------------- | --- | -------------- |
| GET    | `/api/songs?keyword=&category=&limit=` | 公开  | 仅上架歌曲，按点唱量排序   |
| GET    | `/api/songs/count`                     | 管理员 | `{ count }`    |
| GET    | `/api/songs/admin/list?keyword=`       | 管理员 | 含下架歌曲，最多 200 条 |
| GET    | `/api/songs/:id`                       | 公开  | 单曲详情           |
| POST   | `/api/songs`                           | 管理员 | 新增             |
| PATCH  | `/api/songs/:id`                       | 管理员 | 修改 / 上下架       |
| DELETE | `/api/songs/:id`                       | 管理员 | 删除             |
| GET    | `/api/search/online?keyword=&limit=`   | 公开  | 在线曲库搜索（代理网易云）  |

### 队列

| 方法     | 路径                       | 权限  | 说明                                                     |
| ------ | ------------------------ | --- | ------------------------------------------------------ |
| GET    | `/api/queue`             | 公开  | 待唱 + 正在唱，最多 60 条                                       |
| GET    | `/api/queue/mine`        | 登录  | 我的点歌记录，最多 40 条                                         |
| GET    | `/api/queue/count-today` | 管理员 | 今日点歌数 `{ count }`                                      |
| POST   | `/api/queue`             | 登录  | `{ songId, remark }` → `{ item, position, remaining }` |
| POST   | `/api/queue/manual`      | 登录  | 手动点歌 `{ title, artist, remark }`，管理员不限额                |
| POST   | `/api/queue/:id/cancel`  | 登录  | 只能取消自己的、且还在排队的                                         |
| POST   | `/api/queue/advance`     | 管理员 | 切歌 → `{ next }`                                        |
| PATCH  | `/api/queue/:id/status`  | 管理员 | `waiting/singing/done/cancelled`                       |
| POST   | `/api/queue/:id/pin`     | 管理员 | 置顶（priority=99）                                        |
| DELETE | `/api/queue/:id`         | 管理员 | 移除单条                                                   |
| POST   | `/api/queue/clear`       | 管理员 | 清空所有待唱                                                 |

### 用户与设置

| 方法    | 路径               | 权限  | 说明                                       |
| ----- | ---------------- | --- | ---------------------------------------- |
| GET   | `/api/users`     | 管理员 | 用户列表，最多 100 条                            |
| PATCH | `/api/users/:id` | 管理员 | `nickname / role / daily_quota / banned` |
| GET   | `/api/settings`  | 公开  | 点歌开关、队列上限、公告                             |
| PATCH | `/api/settings`  | 管理员 | 修改设置                                     |

### 健康检查

| 路径           | 说明           |
| ------------ | ------------ |
| `/health`    | 不查数据库，用于容器探活 |
| `/health/db` | 查一次数据库，验证连接  |

---

## 五、业务规则放在哪

原来这些判断写在下云的数据库函数里，现在全部在 `src/routes/queue.js` 的 `POST /api/queue` 事务内：

| 规则                                            | 违反时错误码             |
| --------------------------------------------- | ------------------ |
| 是否被拉黑                                         | `BANNED`           |
| 点歌功能是否被管理员暂停                                  | `CLOSED`           |
| 队列是否已满（`queue_limit`）                         | `QUEUE_FULL`       |
| 今日额度是否用完（`daily_quota`，按 `QUOTA_TIMEZONE` 跨日） | `QUOTA_EXCEEDED`   |
| 歌曲是否已下架                                       | `SONG_UNAVAILABLE` |

两个并发保护点：

- `pg_advisory_xact_lock`：队列级写操作串行化，防止多人同时点歌把队列撑破
- `SELECT ... FOR UPDATE`：锁住用户行，防止自己并发点歌刷穿额度

---

## 六、管理员怎么来

- **只有 `.env` 里 `ADMIN_OPENIDS` 列出的微信 openid 才是超级管理员**，不存在"第一个登录者自动成为管理员"
- 配多个管理员用逗号分隔：`ADMIN_OPENIDS=openidA,openidB`
- 生产环境留空会**启动报错**（防止忘配导致无人可管）
- 后续仍可在「用户」页里给其他人授权/撤销管理员，但你自己的 openid 建议始终留在 `ADMIN_OPENIDS` 里兜底
- **`ADMIN_OPENIDS` 里的人不能在「用户」页降级**：角色由环境变量强制，界面上取消后下次登录又会被改回来，
  所以服务端直接返回 `ROLE_LOCKED` 并提示改配置。要真的取消，只能改服务器的 `.env` 再重启。

> 查自己的 openid：先用小程序登录一次，然后 `docker compose exec db psql -U karaoke -d karaoke -c "select owner_id, nickname, role from user_profiles order by created_at desc limit 5;"`，最新一条通常就是你。

---

## 七、曲库与点歌来源

本地曲库只是兜底（`songs` 表 + `db/seed.sql` 预置曲目）。海量歌曲靠两路：

1. **在线曲库搜索**：小程序搜索时，服务端代理网易云公开搜索接口（`GET /api/search/online`），实时返回结果。曲库近乎无限、零版权风险、零维护。
2. **手动点歌**：搜不到时，用户可手动输入歌名（+可选歌手）直接入队（`POST /api/queue/manual`），不依赖任何曲库。

> 注意：在线曲库和手动点歌的歌**不落库**，只在 `queue_items` 里记一条（`is_manual=true`）。这样点歌记录完整，但不会污染正式曲库。

---

## 八、从云端迁移已有数据

如果之前已经把歌曲、用户在云端建好了，直接导出再导入本库即可（表结构一致）：

```bash
# 导出（在原环境执行）
pg_dump "$OLD_DATABASE_URL" -t songs -t user_profiles --data-only --column-inserts > dump.sql

# 导入（在本服务器执行）
docker compose exec -T db psql -U karaoke -d karaoke < dump.sql
```

只需注意：`user_profiles.owner_id` 必须是微信 openid，与云端用户 ID 体系不同的话，用户需要在新系统重新登录一次。

---

## 八、排错

| 现象                                         | 原因 / 处理                                            |
| ------------------------------------------ | -------------------------------------------------- |
| 小程序报 `request:fail url not in domain list` | 微信后台还没配 request 合法域名，或域名不是 HTTPS                   |
| 登录返回 `WECHAT_LOGIN_FAILED`                 | AppID/AppSecret 不对，或同一个 code 被用了两次（code 只能用一次）     |
| 接口 401 反复跳登录                               | `JWT_SECRET` 变了导致旧 token 失效，属正常，重新登录即可             |
| `/health/db` 返回 503                        | 数据库没起或 `DATABASE_URL` 连不上：`docker compose logs db` |
| 第一登录的人不是管理员                                | 库里已有 admin；用 `ADMIN_OPENIDS` 指定，或在用户页手动改角色         |
| 时区不对导致额度不重置                                | 检查 `QUOTA_TIMEZONE`，默认 `Asia/Shanghai`             |

---

## 九、收费点歌（微信支付）

### 计费规则

| 模式 | 规则 |
| --- | --- |
| 免费模式（`pay_enabled = false`） | 全部免费，只受每人每日 `daily_quota` 限制 |
| 收费模式（`pay_enabled = true`） | 每人每日前 `free_quota` 首免费，超出后每首 `price_fen`（分）；付费的不占免费额度，也不受 `daily_quota` 限制 |

超级管理员永远免费、不限次。设置项在管理台首页「收费点歌」里改（单价按「元」填，库里存「分」）。

### 支付流程

1. 用户点歌 → `POST /api/queue`（或 `/api/queue/manual`）
2. 额度内 → 直接入队；超出 → 服务端建 `pay_orders` 单（pending）并返回 `{ needPay, payParams }`
3. 小程序 `wx.requestPayment(payParams)` 拉起收银台
4. 支付成功后小程序调 `POST /api/pay/orders/:outTradeNo/confirm`；服务端不信任客户端，**主动回微信查单**，确认 SUCCESS 才把订单置 paid 并入队
5. 微信异步回调 `POST /api/pay/notify` 也会做同样的事（验签 → 解密 → 金额校验 → 入队），两条路径都是幂等的，谁先到都行

订单入队后会写 `queue_items.paid_fen`，队列里显示「已付费」，取消不退费（前端有明确提示）。

### 必需的配置（没有配置时收费功能会明确报错，不会静默吞单）

```
WXPAY_MCHID           商户号
WXPAY_SERIAL_NO       商户 API 证书序列号
WXPAY_PRIVATE_KEY     apiclient_key.pem 内容（\n 会被还原）或 WXPAY_PRIVATE_KEY_PATH
WXPAY_API_V3_KEY      APIv3 密钥，32 位
WXPAY_NOTIFY_URL      https://你的域名/api/pay/notify
WXPAY_PUBLIC_KEY      微信支付公钥 PEM，或 WXPAY_PUBLIC_KEY_PATH（回调验签用）
```

用 `WXPAY_*_PATH` 时把证书放在宿主机 `${DATA_DIR}/certs/`（已挂到容器 `/app/certs`，只读），
并确保容器内 node 用户（uid 1000）能读：`sudo chmod 644 ${DATA_DIR}/certs/*.pem`。

商户平台侧还要做三件事：开通 JSAPI 支付、把小程序 AppID 关联到商户号、把支付目录/回调域名配好。
配好后用 `curl -s https://你的域名/api/settings | grep pay_ready` 确认 `pay_ready` 为 `true`。

### 对账

```sql
SELECT out_trade_no, owner_id, amount_fen, status, paid_at, queue_item_id
FROM pay_orders ORDER BY created_at DESC LIMIT 20;
```

待支付订单超过 2 小时微信侧会失效，库里仍是 `pending`，不影响对账（以 `paid_at` 为准）。

---

## 十、指定歌手与歌手歌单

### 概念

**歌手 = 管理员**（`user_profiles.role = 'admin'`）。现场驻场歌手同时也是管理台操作员，不需要再单独建一套账号体系。

每位歌手维护一份自己的**会唱歌单**（`singer_songs`）。用户点歌时可以指定「由谁演唱」，服务端据此判断这位歌手会不会这首：

| 情况 | 结果 |
| --- | --- |
| 没指定歌手 | 和以前完全一样，由现场安排 |
| 指定了，歌单里有 | 直接入队，队列显示「XX 演唱」 |
| 指定了，歌单里没有 | 返回 `409 SINGER_NOT_READY`（带 `detail.singerName`），前端弹「XX 还未收录这首歌，是否继续点歌」；用户确认后带 `force: true` 重提，正常入队并标记 `singer_missing` |

判定顺序（从严格到宽松）：`song_id` 相同 → `source_id` 相同 → 归一化「歌名|歌手」相同 → 归一化歌名相同（忽略大小写、空格、全角半角、`（Live）`/`(伴奏)` 这类括号补充、常见标点）。所以「后来（Live）」和「后来」算同一首。

### 接口

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/singers` | 公开 | 可点名的歌手列表（含各人歌单数量） |
| GET | `/api/singers/:id/songs` | 公开 | 某位歌手的歌单（可按 keyword 过滤） |
| GET | `/api/singers/:id/check` | 公开 | 会不会这首（`title`/`artist`/`songId`/`sourceId` 任给其一） |
| GET | `/api/singers/me/songs` | 管理员 | 我的歌单 |
| POST | `/api/singers/me/songs` | 管理员 | 添加：`{title, artist}` / `{songId}` / `{sourceId, title, artist}` 或 `{items: [...]}` 批量 |
| DELETE | `/api/singers/me/songs/:id` | 管理员 | 移出歌单 |
| POST | `/api/singers/me/songs/clear` | 管理员 | 清空自己的歌单 |

点歌接口 `/api/queue`、`/api/queue/manual` 新增两个可选字段：`singerId`（歌手 openid）、`force`（歌单没收录也照点）。

### 使用

小程序 →「管理台」→ 底部「我的歌单」入口（控制台上显示已收录多少首）：
- 搜索歌名 / 歌手，从**本地曲库**或**在线曲库**一键加入
- 搜不到的可以「手动添加」直接填歌名
- 列表里逐条移除，或整份清空

用户端「点歌台」和「歌曲详情页」顶部都有「指定由谁演唱」，默认「任意歌手」；选择会记住，两个页面共用。

### 数据

```sql
-- 某位歌手的歌单
SELECT title, artist, created_at FROM singer_songs WHERE singer_id = 'oXXXX' ORDER BY created_at DESC;

-- 队列里哪些歌指定了歌手、其中多少首是歌单未收录也照点的
SELECT id, title, singer_name, singer_missing FROM queue_items
WHERE singer_id IS NOT NULL AND status IN ('waiting','singing');
```

`queue_items` 新增 `singer_id` / `singer_name` / `singer_missing` 三列，`singer_songs` 是新表。服务启动时会自动建表补列（见 `src/schema-guard.js`），不需要单独跑 migrate；老队列这三列是 NULL，行为不变。

## 十一、表结构与数据库维护

### 表结构是怎么自动修的

`src/schema-guard.js` 的 `applySchema()` 在**每次服务启动**时按固定顺序执行，`npm run migrate` / `docker compose run --rm migrate` 复用的也是它（只有一份实现）：

1. 按 `COLUMNS` 清单逐列 `ALTER TABLE IF EXISTS ... ADD COLUMN IF NOT EXISTS`
2. 执行 `db/schema.sql`（只建表）
3. 执行 `db/indexes.sql`（建索引）
4. 曲库为空时灌 `db/seed.sql`

**顺序不能改。** 索引会引用新增字段（如 `idx_queue_singer → queue_items.singer_id`），
索引必须排在补列之后。曾经把索引写在 `schema.sql` 末尾、补列放在其后，老库缺列 →
建索引报 `42703` → pg 多语句是隐式事务、整份回滚 → 补列永远执行不到 → 服务却照常启动，
表现为所有队列接口 500：`column q.singer_id does not exist`，重启多少次都好不了。

### 新增一个字段要做三件事

| 位置 | 改动 |
|---|---|
| `db/schema.sql` | 在对应 `CREATE TABLE` 里加列（供全新库） |
| `src/schema-guard.js` 的 `COLUMNS` | 追加 `['表', '列', '类型 默认值']`（供老库补列） |
| `db/indexes.sql` | 需要索引的话在这里加，**不要**写进 schema.sql |

改完部署：`docker compose build api && docker compose up -d api`，然后 `curl /health/schema` 确认 `missing` 为空。

### 报 `column xxx does not exist` 怎么查

```bash
curl -s https://你的域名/health/schema          # 列出缺失的表/列
docker compose logs api | grep '\[schema\]'     # 看启动自愈是成功还是报了哪条 DDL 失败
```

日志里如果出现 `N 条 DDL 执行失败`，会附上失败语句原文和错误，按提示修；临时兜底跑一次 `docker compose run --rm migrate`。

### 清空数据重来（慎用）

`docker compose down` / `build --no-cache` **不会**清数据（pgdata 是宿主机 bind mount）。真要重置：

```bash
# 0) 先备份
docker compose exec -T db pg_dump -U karaoke -d karaoke -Fc \
  > /data/karaoke/backup/karaoke-$(date +%F-%H%M).dump

# 1) 只清 schema，不删数据目录（不用 sudo，最省事）
docker compose up -d db
docker compose exec -T db psql -U karaoke -d karaoke \
  -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'

# 2) 重建
docker compose run --rm migrate
```

要从磁盘彻底抹掉（会重新 initdb，需要 root）：

```bash
docker compose down
sudo rm -rf /data/karaoke/pgdata/*        # 保留目录本身和 70:70 属主，否则 postgres 起不来
docker compose up -d db
docker compose run --rm migrate
```

清库代价：用户档案、队列、收费订单、歌手歌单全部清空，曲库回到 20 首种子歌；
`/data/karaoke/uploads` 里的音频和头像文件不会自动删，会变成孤儿文件。
管理员身份不受影响（来自 `.env` 的 `ADMIN_OPENIDS`，不存在数据库里）。
