# 问题跟踪系统（IssueTS）

Vue 3 + Express + PostgreSQL 的问题跟踪系统。设计依据见 `docs/`；已实现部分以代码为事实来源，规划项在文档中显式标注。

> 当前状态：**Docker 形态可部署** — 16 个后端路由模块、11 个前端页面、V1~V90 共 99 个迁移、63 项权限位已落地；Windows 便携版/服务化仍为规划项。

## 技术栈

- 前端：Vue 3 + Vite + Element Plus + Pinia + Vue Router
- 后端：Node.js 24 + Express + express-validator（JWT 鉴权）
- 数据库：PostgreSQL 14（迁移版本化）+ Redis 7（可选缓存）
- 部署：Docker（主）/ Windows 便携版与服务化（次，脚本待开发）

## 本地开发

前置：Node ≥ 24、Docker（PG/Redis 走容器）。

```powershell
# 1. 启动数据库（PostgreSQL + Redis）
docker compose -f docker-compose.dev.yml up -d

# 2. 配置环境（首次）
copy .env.example .env    # 按需修改

# 3. 安装依赖
npm run install:all

# 4. 数据库迁移（V1~V90，共 99 个版本化文件）
npm run migrate

# 5. 启动（两个终端）
npm run dev:server   # 后端 http://localhost:3000
npm run dev:web      # 前端 http://localhost:5173（/api 代理到 3000）
```

验证：浏览器打开 `http://localhost:5173`，首页卡片的 `/health` 返回 `db: up` 即服务连通。

### 移动端 Demo（0.8 / 0.5a）

无需后端、域名和平台资质即可运行移动端可点击原型：

```powershell
npm run dev:mobile-demo       # http://127.0.0.1:5174
npm run build:mobile-demo     # 构建 H5 产物到 web/mobile-demo/dist
npm run validate:mobile-demo  # 结构、Mock 接口、条件编译标记与产物校验
```

Demo 使用 Mock 数据，字段口径已与后端对齐（`profileOf`/`project_plans`/`ISSUE_FIELDS`/`statDims`/`loadMatrix`/注册与项目申请 schema）；`validate:mobile-demo` 会校验权威字段存在且旧字段未回退。字段映射与评审结果见 `docs/移动端_Demo与0.5a验证记录.md` 第 10 节。从原型到四端发版的后续执行步骤见 `docs/移动端分阶段执行计划.md`。

VS Code 运行和调试中可选择 **“移动端 Demo：Chrome 调试（5174）”** 或 **“移动端 Demo：Edge 调试（5174）”**，会自动启动 Demo 并打开浏览器；不依赖后端、不占用 `3000`。

## 常用命令

| 命令 | 说明 |
|---|---|
| `npm run dev:server` / `dev:web` | 分别启动后端/前端开发服务 |
| `npm run dev:mobile-demo` | 启动移动端 0.8 Demo（5174，不依赖后端） |
| `npm run build:mobile-demo` / `validate:mobile-demo` | 构建 / 校验移动端 Demo 与 0.5a 骨架 |
| `npm run migrate` / `seed` | 执行数据库迁移 / 种子（生产受 `SEED_ON_BOOT` 控制） |
| `./deploy/scripts/install.sh` | Docker 一键安装与首次初始化（详见 `docs/首次安装与初始化.md`） |
| `npm run build` | 前端构建 → `public/`（后端同进程托管） |
| `npm run release` | 生成 Docker 生产发布包（`dist/issuets-v<版本>-source/`，含初始化手册与 manifest） |
| `npm run release:enterprise` | 同上，额外附带 `API契约.md` 与 `架构设计.md` |
| `docker compose up -d --build` | 生产形态（postgres + redis + app + nginx 默认全部启动） |

发版包按白名单复制源码与文档，排除 `.env`、证书、运行时数据与内部开发文档；`manifest.json` 记录每个文件的 SHA256。`docs/` 被 gitignore，故由脚本显式复制。最小包输出 `dist/issuets-v<版本>-source/`，企业版输出 `dist/issuets-v<版本>-source-enterprise/`，两者不会互相覆盖。命令行可覆盖版本：`node scripts/release.js --version=1.0.1`。

暂不配置 CI 时，按 `docs/手动发版清单.md` 逐步执行发版；执行过程中若有步骤或命令变化，需同步更新该手册。

## 目录

```
server/   Express 后端（routes→services→db 分层，无 controllers；migrations 版本化）
web/      Vue3 前端（views/components/composables/store/api，主题三套）
deploy/   Docker 入口脚本与 DB 等待探针
nginx/    反代与安全头配置（默认启用，静态资源由 app 托管）
scripts/  构建/打包脚本
docs/     规格文档（需求/架构/数据模型/API 契约/页面原型）
config/   app.env.example 部署配置模板
```

## 环境配置

敏感信息走 `.env`（不入库），模板见 `.env.example`；部署态模板 `config/app.env.example`。

## 生产部署：证书开关（TLS）

`TLS_ENABLED` 是唯一开关，默认 `false`（HTTP，nginx 对外监听 80，仅用于本机或可信内网）。nginx 按该值选择 `nginx/nginx.conf`（HTTP）或 `nginx/nginx.ssl.conf`（HTTPS）；后端 Refresh Cookie 的 `Secure` 属性自动跟随该开关，如需单独覆盖可显式设置 `COOKIE_SECURE=true/false`。

证书固定在项目根目录 `certs/`，文件名必须为 `fullchain.pem`（证书链）与 `privkey.pem`（私钥）。这两个文件已被 `.gitignore` 排除，打包/提交时不会带上。

**关闭证书（默认）**

```powershell
# .env
TLS_ENABLED=false
docker compose up -d --force-recreate nginx app
```

访问 `http://<主机>:80`（端口由 `NGINX_PORT` 控制）。此时 app 端口只绑定 `127.0.0.1`，不要对外暴露。

**开启证书**

```powershell
# 1. 将证书放到 certs/fullchain.pem 与 certs/privkey.pem
# 2. .env
TLS_ENABLED=true
NGINX_SSL_PORT=443
# 3. 重建 nginx（同时重启 app 以刷新 Cookie 的 Secure 属性）
docker compose up -d --force-recreate nginx app
```

访问 `https://<主机>`，HTTP 80 自动跳转 HTTPS。若 `TLS_ENABLED=true` 但证书缺失或为空，nginx 容器会打印明确错误并拒绝启动，这是预期的安全行为；要么补齐证书，要么改回 `false`。

切换开关后必须 `--force-recreate`，否则容器内的环境变量与 nginx 配置不会更新。打包分发时需携带 `nginx/`、`deploy/`、`docker-compose.yml` 与 `.env.example`；`certs/` 目录保留为空即可，证书在部署现场按上述约定注入。

**首次登录强制改密**

人员档案下推创建的用户、管理员重置过密码的账号，首次登录都会强制弹出改密窗口；种子 `admin` 当前基线默认不强制改密。改密完成前业务接口统一返回 `40301`（`/auth/me`、`/auth/change-password`、`/auth/logout` 与只读配置接口除外）。弹窗可点击“取消，返回登录”：取消会退出登录并回到登录页，强制改密标记不清，下次登录仍会提示。改密成功后自动清除标记，无需管理员介入。
