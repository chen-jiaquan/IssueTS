#!/bin/sh
# 等待 PG 就绪 → 迁移 → 按开关种子 → 启动 Node
set -e

echo "[entrypoint] 等待 PostgreSQL 就绪..."
node deploy/wait-for-db.js

case "$(printf '%s' "${RUN_MIGRATIONS_ON_START:-true}" | tr '[:upper:]' '[:lower:]')" in
  true|1|yes)
    echo "[entrypoint] 执行数据库迁移..."
    node server/src/db/migrate.js
    ;;
  *)
    echo "[entrypoint] 已关闭启动时自动迁移（RUN_MIGRATIONS_ON_START=${RUN_MIGRATIONS_ON_START}），由独立迁移任务执行"
    ;;
esac

if [ "${SEED_ON_BOOT:-false}" = "true" ]; then
  echo "[entrypoint] 执行种子数据（幂等）..."
  node server/src/db/seed.js
fi

echo "[entrypoint] 启动应用..."
exec node server/src/server.js
