# 可替换的基础镜像：国内拉不动 Docker Hub 时，
# 在 .env 里设 NODE_IMAGE=docker.m.daocloud.io/library/node:22-alpine
ARG NODE_IMAGE=node:22-alpine
FROM ${NODE_IMAGE}

WORKDIR /app

# npm 源同样可换，默认走国内镜像
ARG NPM_REGISTRY=https://registry.npmmirror.com

# 先只装依赖，利用镜像层缓存
COPY package.json package-lock.json ./
RUN npm config set registry "${NPM_REGISTRY}" \
 && npm ci --omit=dev --no-audit --no-fund \
 && npm cache clean --force \
 && npm config delete registry

COPY src ./src
COPY db ./db
COPY scripts ./scripts

# 上传目录：node 用户可写（存用户头像等）
RUN mkdir -p /app/uploads && chown -R node:node /app/uploads

ENV NODE_ENV=production
EXPOSE 3000

USER node
CMD ["node", "src/server.js"]
