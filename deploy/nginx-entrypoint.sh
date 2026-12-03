#!/bin/sh
# nginx 配置选择器：TLS_ENABLED=true 使用 HTTPS 配置，否则使用 HTTP 配置。
# 由 docker-compose 以 /bin/sh 显式调用，不依赖文件可执行位。
set -e

CONF=/etc/nginx/conf.d/default.conf
TLS_ENABLED="${TLS_ENABLED:-false}"

case "$(printf '%s' "$TLS_ENABLED" | tr '[:upper:]' '[:lower:]')" in
  true|1|yes)
    for cert in fullchain.pem privkey.pem; do
      if [ ! -s "/etc/nginx/certs/$cert" ]; then
        echo "[nginx] TLS_ENABLED=true 但缺少证书 /etc/nginx/certs/$cert" >&2
        echo "[nginx] 请将证书放到项目 certs/ 目录后重试，或设置 TLS_ENABLED=false" >&2
        exit 1
      fi
    done
    cp /etc/nginx/issuests/nginx.ssl.conf "$CONF"
    echo "[nginx] HTTPS 已启用（443），HTTP 80 自动跳转 HTTPS"
    ;;
  *)
    cp /etc/nginx/issuests/nginx.conf "$CONF"
    echo "[nginx] HTTP 模式（TLS 已关闭），仅供本机或可信内网使用"
    ;;
esac

exec nginx -g 'daemon off;'
