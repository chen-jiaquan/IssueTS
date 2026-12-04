#!/bin/sh
# IssueTS 一键安装（Docker 生产部署）
# 用法：./deploy/scripts/install.sh
# 可选：ENABLE_CACHE=1 ENABLE_PROXY=1 ./deploy/scripts/install.sh
# 行为：准备 .env → 补齐密钥 → 检测是否已初始化 → 首次初始化 → 等待健康 → 关闭种子开关
set -e

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
cd "$ROOT"
ENV_FILE="$ROOT/.env"
EXAMPLE_FILE="$ROOT/.env.example"

log() { printf '[install] %s\n' "$1"; }
die() { printf '[install] 错误：%s\n' "$1" >&2; exit 1; }

# 读取/写入 .env 中的单个键（POSIX sh，无 sed -i 平台差异）
read_env_key() {
  awk -v k="$1" '$0 ~ "^" k "=" { sub("^" k "=", ""); print; exit }' "$ENV_FILE"
}
set_env_key() {
  _key=$1
  _val=$2
  _tmp="${ENV_FILE}.install.tmp"
  awk -v k="$_key" -v v="$_val" '
    $0 ~ "^" k "=" { print k "=" v; found = 1; next }
    { print }
    END { if (!found) print k "=" v }
  ' "$ENV_FILE" > "$_tmp" && mv "$_tmp" "$ENV_FILE"
}
gen_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  else
    LC_ALL=C od -An -tx1 -N32 /dev/urandom | tr -d ' \n'
  fi
}
wait_postgres() {
  _i=0
  until docker compose exec -T postgres pg_isready -U "$cfg_pg_user" -d "$cfg_pg_db" >/dev/null 2>&1; do
    _i=$((_i + 1))
    [ "$_i" -lt 60 ] || die "PostgreSQL 在 120 秒内仍未就绪，请查看 docker compose logs postgres"
    sleep 2
  done
}
wait_app() {
  _i=0
  until docker compose exec -T app node -e "fetch('http://127.0.0.1:'+(process.env.APP_PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; do
    _i=$((_i + 1))
    [ "$_i" -lt 60 ] || die "应用 /health 在 120 秒内仍未通过，请查看 docker compose logs app"
    sleep 2
  done
}

command -v docker >/dev/null 2>&1 || die "未找到 docker 命令"
docker compose version >/dev/null 2>&1 || die "需要 Docker Compose v2（docker compose）"
[ -f "$ROOT/docker-compose.yml" ] || die "缺少 $ROOT/docker-compose.yml"

if [ ! -f "$ENV_FILE" ]; then
  [ -f "$EXAMPLE_FILE" ] || die "缺少 $EXAMPLE_FILE，无法生成 .env"
  cp "$EXAMPLE_FILE" "$ENV_FILE"
  log "已从 .env.example 生成 .env"
fi

# 使用 cfg_ 前缀，避免覆盖外部传入的同名环境变量（会让 compose 插值端口/账号回落到 .env）
cfg_pg_user=${POSTGRES_USER:-$(read_env_key POSTGRES_USER)}
cfg_pg_db=${POSTGRES_DB:-$(read_env_key POSTGRES_DB)}
cfg_app_port=${APP_PORT:-$(read_env_key APP_PORT)}
cfg_nginx_port=${NGINX_PORT:-$(read_env_key NGINX_PORT)}
cfg_ssl_port=${NGINX_SSL_PORT:-$(read_env_key NGINX_SSL_PORT)}
[ -n "$cfg_pg_user" ] || cfg_pg_user=issue
[ -n "$cfg_pg_db" ] || cfg_pg_db=issue_tracker
[ -n "$cfg_app_port" ] || cfg_app_port=3000
[ -n "$cfg_nginx_port" ] || cfg_nginx_port=80
[ -n "$cfg_ssl_port" ] || cfg_ssl_port=443

# 生产必需密钥：缺失则生成，避免空 JWT_SECRET / 空数据库口令
if [ -z "$(read_env_key JWT_SECRET)" ]; then
  set_env_key JWT_SECRET "$(gen_secret)"
  log "已生成 JWT_SECRET"
fi
if [ -z "$(read_env_key POSTGRES_PASSWORD)" ]; then
  set_env_key POSTGRES_PASSWORD "$(gen_secret)"
  log "已生成 POSTGRES_PASSWORD"
fi

FRESH_INSTALL=0
cfg_admin_pwd=${SEED_PASSWORD_ADMIN:-$(read_env_key SEED_PASSWORD_ADMIN)}
if [ -z "$cfg_admin_pwd" ]; then
  cfg_admin_pwd="Adm-$(gen_secret | cut -c1-20)"
  set_env_key SEED_PASSWORD_ADMIN "$cfg_admin_pwd"
  FRESH_INSTALL=1
  log "已生成 SEED_PASSWORD_ADMIN"
fi

cfg_tls=${TLS_ENABLED:-$(read_env_key TLS_ENABLED)}
case "$(printf '%s' "$cfg_tls" | tr '[:upper:]' '[:lower:]')" in
  true|1|yes)
    for cert in fullchain.pem privkey.pem; do
      [ -s "$ROOT/certs/$cert" ] || die "TLS_ENABLED=true 但缺少 certs/$cert，请放入证书或改回 false"
    done
    ;;
esac

# 通过 compose 命令行参数传递 profile，不修改 compose 文件
set --
if [ "${ENABLE_CACHE:-0}" = "1" ]; then set -- "$@" --profile cache; fi
if [ "${ENABLE_PROXY:-0}" = "1" ]; then set -- "$@" --profile proxy; fi

# 先起数据库，避免应用抢跑；同时用种子标记判断是否已有数据
log "启动 PostgreSQL..."
docker compose up -d postgres
wait_postgres

SEEDED=$(docker compose exec -T postgres psql -U "$cfg_pg_user" -d "$cfg_pg_db" \
  -tAc "SELECT 1 FROM app_meta WHERE key='seed_version'" 2>/dev/null | tr -d '[:space:]' || true)

if [ "$SEEDED" = "1" ]; then
  log "检测到数据库已初始化，跳过种子（不会覆盖现有用户与权限）"
  set_env_key SEED_ON_BOOT false
  FRESH_INSTALL=0
else
  log "首次初始化：临时开启 SEED_ON_BOOT"
  set_env_key SEED_ON_BOOT true
fi

log "启动应用服务..."
docker compose "$@" up -d
wait_app

if [ "$SEEDED" != "1" ]; then
  SEEDED=$(docker compose exec -T postgres psql -U "$cfg_pg_user" -d "$cfg_pg_db" \
    -tAc "SELECT 1 FROM app_meta WHERE key='seed_version'" 2>/dev/null | tr -d '[:space:]' || true)
  [ "$SEEDED" = "1" ] || die "种子未写入，请查看 docker compose logs app"
fi

# 关键：关闭种子开关并重建 app，避免后续重启把演示数据写回
set_env_key SEED_ON_BOOT false
docker compose "$@" up -d --force-recreate app
wait_app

log "安装完成"
if [ "${ENABLE_PROXY:-0}" = "1" ]; then
  case "$(printf '%s' "$cfg_tls" | tr '[:upper:]' '[:lower:]')" in
    true|1|yes) printf '  访问地址：https://<主机>:%s/\n' "$cfg_ssl_port" ;;
    *) printf '  访问地址：http://<主机>:%s/\n' "$cfg_nginx_port" ;;
  esac
else
  printf '  访问地址：http://127.0.0.1:%s/（未启用 proxy，仅本机可访问）\n' "$cfg_app_port"
fi
if [ "$FRESH_INSTALL" = "1" ]; then
  printf '  管理员账号：admin / %s\n' "$cfg_admin_pwd"
  printf '  该口令只显示这一次，首次登录会强制改密。\n'
else
  printf '  管理员账号沿用已有配置，未显示口令。\n'
fi
printf '  后续设置（改密、清理演示数据、建账号）：docs/首次安装与初始化.md 第 5 节\n'
