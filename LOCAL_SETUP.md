# Gravity 本地环境配置

从仓库根目录开始。Windows 使用 PowerShell，macOS 使用终端。两个仓库是独立副本，任选一个即可。切换副本前先退出桌面应用并停止网站，避免共用端口或误连上次保存的服务。

| 目标 | 配置文件 | 需要 PostgreSQL |
| --- | --- | --- |
| 运行桌面端，使用本机数据 | 默认无需配置，模型密钥可在设置页填写 | 否 |
| 只浏览官网 | 默认无需配置 | 否 |
| 测试注册、登录、管理后台和托管服务 | `apps/site/.env.local`，桌面端设置服务地址 | 是 |

## Windows 一键创建桌面快捷方式

安装下方列出的 Node.js 和 pnpm 后，关闭正在运行的 Gravity，在项目根目录双击 [Setup-Gravity.cmd](Setup-Gravity.cmd)。首次运行需要联网下载依赖。脚本会安装锁文件中的依赖、准备 Electron 和 SQLite、编译桌面端，并在本机桌面创建 **引力场 Gravity** 快捷方式。完成后可跳过下方的手动构建步骤。

日常双击快捷方式即可，无需打开终端、Codex 或启动开发服务器。客户端直接读取本机编译结果，启动时不加载根目录 `.env`，请在应用设置中保存模型密钥和服务地址。使用本地数据无需启动网站。若服务地址指向本机，请另行启动对应的服务端。

- 这不是独立安装包。保留项目目录和依赖，更新源码或移动目录后重新运行脚本。
- 脚本会复用指向当前副本的快捷方式。已有同名入口指向其他目录时，新入口会自动编号。
- 仅需补建快捷方式时，在已完成编译的仓库根目录运行 `powershell.exe -NoProfile -File .\scripts\setup-gravity.ps1 -ShortcutOnly`。
- 如系统策略禁止运行 PowerShell 脚本，可按下方步骤手动安装依赖并运行 `pnpm build`，然后在桌面新建快捷方式。目标选择本仓库的 `node_modules\electron\dist\electron.exe`，在带引号的路径后加空格和一个英文句点，起始位置填本仓库的 `apps\desktop` 绝对路径，图标选择 `apps\desktop\build\icon.ico`。

## 1. 安装开发工具

推荐 Node.js 22 LTS 和项目锁定的 pnpm 10.23.0。已有对应版本可跳过安装命令。Windows 如遇 PowerShell 脚本策略限制，可将命令中的 `npm` 和 `pnpm` 换成 `npm.cmd` 和 `pnpm.cmd`。

```sh
node -v
npm install -g pnpm@10.23.0
pnpm -v
pnpm install --frozen-lockfile
```

安装时允许项目已声明的原生依赖构建。首次启动桌面端前，在根目录为 Electron 编译 SQLite 绑定。

```sh
pnpm --filter @gravity/desktop rebuild:native
pnpm dev
```

看到桌面窗口后，保持服务地址为空即可走本地开发模式。桌面端使用本机 SQLite，开发登录和服务端账号互相独立。生成图片需要在设置中配置有图像权限的 MiniMax 密钥。模型调用可能计费。

## 2. 仅预览网站

另开终端，进入同一仓库根目录，执行 `pnpm dev:site`，访问 [本地官网](http://127.0.0.1:3000)。未配置 `DATABASE_URL` 时可预览静态内容。需要测试账号和后台时，先停止网站，再按下一节配置。

## 3. 连接本地数据库与后台

已有 PostgreSQL 时，创建一个专用开发库和有权在该库建表的用户。也可以启动 Docker Desktop，用以下命令创建 PostgreSQL 16 开发容器。先把 `CHANGE_ME` 替换成自选的本地随机密码，建议使用十六进制字符串。

```sh
docker run --name gravity-dev-db -e POSTGRES_USER=gravity -e POSTGRES_PASSWORD=CHANGE_ME -e POSTGRES_DB=gravity -p 127.0.0.1:5432:5432 -v gravity-dev-data:/var/lib/postgresql/data -d postgres:16-alpine
docker exec gravity-dev-db pg_isready -U gravity -d gravity
```

等待显示 `accepting connections`。以后用 `docker stop gravity-dev-db` 和 `docker start gravity-dev-db` 停启。已有数据卷会保留初始密码。若 5432 被占用，将映射改为 `127.0.0.1:5433:5432`，同时修改下方连接串的端口。

从根目录复制[网站模板](apps/site/.env.example)。已有文件时只补缺失项。

```powershell
# Windows PowerShell
if (!(Test-Path apps/site/.env.local)) { Copy-Item apps/site/.env.example apps/site/.env.local }
```

```sh
# macOS
cp -n apps/site/.env.example apps/site/.env.local
```

编辑 `apps/site/.env.local`，逐项核对以下配置。

| 变量 | 本机填写方式 |
| --- | --- |
| `DATABASE_URL` | `postgres://gravity:CHANGE_ME@127.0.0.1:5432/gravity`，密码与开发库一致，特殊字符须 URL 编码 |
| `NEXT_PUBLIC_SITE_URL` | `http://127.0.0.1:3000` |
| `ADMIN_ACCOUNT` / `ADMIN_PASSWORD` | 管理账号默认 `admin`，自行设置独立强密码 |
| `ADMIN_TOTP_SECRET` | 本地开发可留空。测试动态验证码时填写至少 32 个字符的 Base32 密钥并绑定验证器 |
| `GRAVITY_AI_CONFIG_KEY` | 在后台保存模型密钥前生成一次，保存为 64 位十六进制串。更换后旧配置可能无法解密 |
| `MINIMAX_API_KEY` / `DEEPSEEK_API_KEY` | 按需配置服务端模型。桌面设置中的密钥不会自动填入网站 |
| `RESEND_API_KEY` / `RESEND_FROM` | 测试找回密码时配置邮件服务及已验证的发件地址 |

每次运行以下命令可生成一份独立随机值。数据库密码、管理员密码和加密密钥请分别生成。

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

**启动前核对数据库地址。** 服务启动时会自动执行迁移和初始化数据。只使用本地开发库，并检查终端中是否已有 `DATABASE_URL` 或 `MIGRATION_DATABASE_URL` 覆盖文件配置。不要连接生产库。

运行 `pnpm dev:site`，检查终端无迁移错误。访问[管理后台](http://127.0.0.1:3000/admin)测试登录，打开[套餐接口](http://127.0.0.1:3000/api/v1/plans)检查 JSON 响应。修改环境变量后重启服务。

## 4. 桌面端联调

在另一个终端运行 `pnpm dev`。在桌面端设置中将服务地址保存为 `http://127.0.0.1:3000`，然后用本地网站的测试账号注册或登录。切回本地模式时清空服务地址，退出后重新启动。

如需通过文件配置桌面端，复制[桌面模板](.env.example)为根目录 `.env`，填入需要的变量。普通 `pnpm dev` 不保证读取根目录 `.env`。使用以下命令显式加载，代替 `pnpm dev`。

```sh
cd apps/desktop
node --env-file=../../.env ../../node_modules/electron-vite/bin/electron-vite.js dev --watch
cd ../..
```

已保存的服务地址优先于 `GRAVITY_API_URL`，包括保存过的空值。连接异常时先检查设置页。根目录 `.env` 和 `apps/site/.env.local` 分开维护，密钥不要使用 `NEXT_PUBLIC_` 前缀。只提交示例文件，不提交本机配置、数据库或凭据。

## 5. 排查问题

- **SQLite 报 NODE_MODULE_VERSION 或找不到绑定**。关闭 Electron，重新运行第 1 节的 `rebuild:native`。Windows 若需源码编译，安装 Python 3 和 Visual Studio Build Tools 的 C++ 桌面开发工作负载。macOS 可用 `xcode-select --install` 安装命令行工具。
- **网站无法启动**。检查 3000 端口、数据库连接串和建表权限。只预览官网时将 `DATABASE_URL` 留空并重启。
- **桌面端提示无法连接服务端**。先用浏览器访问本地官网，检查设置中的端口及协议。两份仓库不要同时启动同一端口的网站。
- **验证代码**。`pnpm typecheck` 检查类型，`pnpm check:schema-sync` 核对表结构，`pnpm test` 运行测试。部分集成测试会通过 Docker 新建临时数据库，没有容器运行环境时会跳过。
