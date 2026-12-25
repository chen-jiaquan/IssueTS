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

### 移动端正式工程（H5 / Android / 微信小程序）

正式 H5 工程在 `apps/mobile/`，`npm run dev:mobile` 默认以 Mock 模式启动（5175），仅用于无后端验布局；连接真实后端时用 `VITE_MOBILE_USE_MOCK=false MOBILE_API_TARGET=http://127.0.0.1:3000` 启动，字段口径以 `docs/API契约.md` 与 `docs/数据模型.md` 为准。

0.8/0.5a 原型目录 `web/mobile-demo/` 已归档移除，历史验收记录见 `docs/移动端_Demo与0.5a验证记录.md`；后续执行步骤见 `docs/移动端分阶段执行计划.md`。

## 常用命令

| 命令 | 说明 |
|---|---|
| `npm run dev:server` / `dev:web` | 分别启动后端/前端开发服务 |
| `npm run dev:mobile` / `build:mobile` | 启动（5175）/ 构建正式移动端 H5 工程 |
| `npm run validate:mobile` / `validate:m1` / `validate:m234` / `validate:migrate` | 移动端工程骨架与功能迁移校验 |
| `npm run migrate` / `seed` | 执行数据库迁移 / 种子（生产受 `SEED_ON_BOOT` 控制） |
| `./deploy/scripts/install.sh` | Docker 一键安装与首次初始化（详见 `docs/首次安装与初始化.md`） |
| `npm run build` | 前端构建 → `public/`（后端同进程托管） |
| `npm run release` | 生成 Docker 生产发布包（`dist/issuets-v<版本>-source/`，含初始化手册与 manifest） |
| `npm run release:enterprise` | 同上，额外附带 `API契约.md` 与 `架构设计.md` |
| `docker compose up -d --build` | 生产形态（postgres + redis + app + nginx 默认全部启动） |

生产镜像同时构建移动端 H5 到 `/app/public/m/`，手机浏览器可直接访问 `https://<域名>/m/`（Web 登录页也有「手机端」入口），与 Web 同源、共用账号权限与登录态；同源单会话约束下，手机端登录会挤掉其他端在线会话。

发版包按白名单复制源码与文档（含 `apps/mobile/` 的 H5 构建源码，排除 `android-wrapper` 与 Gradle 缓存），排除 `.env`、证书、运行时数据与内部开发文档；`manifest.json` 记录每个文件的 SHA256。`docs/` 被 gitignore，故由脚本显式复制。最小包输出 `dist/issuets-v<版本>-source/`，企业版输出 `dist/issuets-v<版本>-source-enterprise/`，两者不会互相覆盖。命令行可覆盖版本：`node scripts/release.js --version=1.0.1`。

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
