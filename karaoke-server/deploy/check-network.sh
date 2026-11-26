#!/usr/bin/env bash
# 诊断 Docker 拉不到镜像的原因。只读脚本，不修改任何配置。
# 用法：bash deploy/check-network.sh

set -u

hr() { printf '%s\n' "------------------------------------------------------------"; }

echo
echo "== 1. Docker 是否在跑，加速器配了没有 =="
hr
docker version --format 'client {{.Client.Version}}  /  server {{.Server.Version}}' 2>/dev/null \
  || echo "docker 命令不可用或无权限"
echo
echo "-- /etc/docker/daemon.json --"
if [ -f /etc/docker/daemon.json ]; then cat /etc/docker/daemon.json; else echo "(文件不存在)"; fi
echo
echo "-- 当前生效的 Registry Mirrors --"
mirrors="$(docker info 2>/dev/null | sed -n '/Registry Mirrors/,/^[A-Z]/p' | sed '1d;/^[A-Z]/d')"
if [ -z "$(printf '%s' "$mirrors" | tr -d ' \n')" ]; then
  echo "!!! 为空：加速器没生效，Docker 会直连 registry-1.docker.io（国内基本必失败）"
else
  printf '%s\n' "$mirrors"
fi

echo
echo "== 2. Docker Hub 域名解析情况 =="
hr
for h in registry-1.docker.io auth.docker.io; do
  printf '%-24s ' "$h"
  ip="$(getent hosts "$h" 2>/dev/null | awk '{printf "%s ", $1}')"
  if [ -z "$ip" ]; then echo "解析失败"; else
    echo "$ip"
    case "$ip" in
      162.125.*|0.0.0.0*|127.0.0.1*) echo "                          ^ 被污染/劫持的地址，不是真实 Docker Hub" ;;
    esac
  fi
done

echo
echo "== 3. 候选镜像站连通性（200 或 401 = 可用；000 = 不通）=="
hr
ok_list=""
for h in docker.m.daocloud.io docker.1ms.run hub.rat.dev dockerpull.org docker.xuanyuan.me docker.1panel.live; do
  printf '%-26s ' "$h"
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "https://$h/v2/" 2>/dev/null || echo 000)"
  case "$code" in
    200|401) echo "$code  OK"; ok_list="$ok_list $h" ;;
    000)     echo "不通" ;;
    *)       echo "$code" ;;
  esac
done

echo
echo "== 4. 建议 =="
hr
if [ -z "$ok_list" ]; then
  echo "公共镜像站全部不通。走阿里云专属加速器（同地域内网，最稳）："
  echo "  控制台 → 容器镜像服务 ACR → 镜像工具 → 镜像加速器，复制形如"
  echo "  https://xxxxxx.mirror.aliyuncs.com 的地址，写进 /etc/docker/daemon.json"
else
  echo "可用镜像站:$ok_list"
  echo
  echo "最快做法：在 .env 里加两行（不用动 Docker 全局配置）"
  first="$(echo $ok_list | awk '{print $1}')"
  echo "  NODE_IMAGE=$first/library/node:22-alpine"
  echo "  POSTGRES_IMAGE=$first/library/postgres:16-alpine"
  echo "然后 docker compose up -d --build"
fi
echo
