#!/usr/bin/env bash
# 公开仓库的通用卫生检查：私网地址、家目录路径、Tailscale 域名、常见令牌前缀。
# 具体内部主机名只留在本机的推送词表里，不进仓库。
set -u
cd "$(dirname "$0")/.."
fail=0
check() {
  local label=$1 pattern=$2 exclude=${3:-}
  local hits
  hits=$(git grep -nE "$pattern" -- . ':!package-lock.json' ':!*.png' ':!*.woff2' ${exclude:+"$exclude"} 2>/dev/null || true)
  if [ -n "$hits" ]; then
    echo "== $label"
    echo "$hits"
    fail=1
  fi
}
check "私网 IPv4" '(^|[^0-9])(192\.168\.[0-9]+\.[0-9]+|10\.[0-9]+\.[0-9]+\.[0-9]+|172\.(1[6-9]|2[0-9]|3[01])\.[0-9]+\.[0-9]+)' ':!.env.example'
check "家目录路径" '/home/[A-Za-z0-9._-]+/'
check "Tailscale 域名" '\.ts\.net'
check "凭据前缀" '\b(sk-[A-Za-z0-9]{16,}|xox[bap]-[A-Za-z0-9-]+)'
exit $fail
