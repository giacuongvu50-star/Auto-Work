# 引力场 Gravity（Auto-Work）

> 面向个人创作者与产品团队的一体化 AI 运营与短视频创作工作台（macOS / Windows Electron 客户端 + Next.js 管理后台与托管服务）。

## 核心能力

- **双轨运营工作台**：
  - **产品推广（A 线）**：产品资料采集建档 → 推广就绪度诊断 → 增长策略 → 30 天内容日历 → 审核与多渠道发布 → 数据复盘。
  - **个人账号（B 线）**：个人档案 → 赛道与定位规划 → 热点发现 → 图文/视频内容生产 → 持续复盘。
- **原生节点式创作画布（Canvas Studio）**：
  - AI 导演自动编排角色、场景、分镜图与视频连线，支持工作流模板、JSON 导入/导出与 `⌘F / Ctrl+F` 节点快速检索定位。
  - 本地内置 FFmpeg + Sharp 引擎：单镜入出点裁切、胶片条抽帧、中文字幕烧录、`.srt` 字幕导出、TTS 批量配音、BGM 人声自动闪避（`sidechaincompress`）、分阶段导出进度条与中途取消，成片一键送入审核中心。
- **模型接入与运行模式**：
  - **本地 BYOK 模式**：在客户端「设置 → 模型服务」填入 DeepSeek（文本/策划/导演）与 MiniMax 国内站（生图 / H3 / 海螺视频 / 配音）API Key，使用系统钥匙串 / Windows DPAPI 加密存储，并内置零费用连通性测试。
  - **平台托管模式**：配置云端服务地址并登录后，由管理后台统一托管模型密钥与额度策略。
  - **离线演示模式**：不填任何密钥亦可跑通全链路与本地 FFmpeg 剪辑。

---

## 本地开发（macOS / Windows）

**Windows 桌面快捷方式**：安装 Node.js 22 和 pnpm 10.23.0 后，在仓库根目录双击 [Setup-Gravity.cmd](Setup-Gravity.cmd)。首次构建完成后，日常双击桌面的「引力场 Gravity」即可。请保留项目目录。

完整步骤见 [本地环境配置指南](LOCAL_SETUP.md)，包含 Windows 和 macOS 安装、PostgreSQL 初始化、管理员登录、模型密钥和桌面端联调。

推荐 Node.js 22 LTS 和 pnpm 10.23.0。在仓库根目录执行以下命令即可启动本地桌面端。

```sh
pnpm install --frozen-lockfile
pnpm --filter @gravity/desktop rebuild:native
pnpm dev
```

另开终端运行 `pnpm dev:site` 可预览官网。需要账号和管理后台时，先按指南配置 `apps/site/.env.local`。桌面端可直接在设置中填写模型密钥，或按指南加载根目录 `.env`。

### 常用工程命令

```bash
pnpm typecheck     # 全仓 TypeScript 类型检查（core / desktop / site）
pnpm test          # 运行 Vitest 单元测试
pnpm build         # 构建桌面端主进程 / Preload / 渲染层产物
pnpm build:site    # 构建官网与管理员控制台
pnpm verify        # 一键门禁：typecheck + schema 同步检查 + 桌面构建 + 包体预算校验
pnpm verify:all    # 完整门禁：pnpm verify + 全量 Vitest
```

### 桌面端打包

```bash
pnpm --filter @gravity/desktop build:mac   # macOS (.dmg / .zip)
pnpm --filter @gravity/desktop build:win   # Windows (.exe / NSIS)
pnpm --filter @gravity/desktop build:dir   # 仅生成未压缩目录用于本地烟雾测试
```

---

## 仓库结构

| 目录 / 模块 | 说明 |
| --- | --- |
| [packages/core/src](packages/core/src) | 跨端共享业务模型、数据库 Schema、画布 DAG/布局、提示词与合规规则（`@gravity/core`） |
| [packages/ambient](packages/ambient) | 官网与桌面认证页共享视觉层（桌面端通过 `AmbientEntrySurface.tsx` 按需加载认证子集） |
| [apps/desktop/src/main](apps/desktop/src/main) | Electron 主进程：本地 SQLite、加密密钥、画布执行器与 FFmpeg 合片（`production/canvas/`）、设置与认证 IPC（`settingsIpc.ts`）、本地存储清理（`localStorageCleanup.ts`） |
| [apps/desktop/src/renderer/src](apps/desktop/src/renderer/src) | React 19 + Tailwind v4 桌面界面：`pages/`（工作台、创作画布、审核中心、素材库、数据中心、设置）与 `components/content/video/canvas/`（节点、轻剪辑弹窗、导演面板） |
| [apps/site](apps/site) | Next.js 官网、云端 API 与管理员控制台（`/admin`：仪表盘、用户、账单、模型与服务配置、发布版本、审计日志） |
| [apps/extension](apps/extension) & [apps/native-host](apps/native-host) | 浏览器采集/发布扩展与本机宿主桥接 |

See [database setup](deploy/database/README.md) and [privacy template](docs/13-privacy-policy.md). Configure your own provider keys, database, contact addresses and signing secrets before deployment. This source distribution includes no live credentials or user data.

## GitHub Actions

The [automation templates](deploy/github-actions) are inactive. To enable CI, macOS collection tests or releases, review the corresponding YAML files, configure the required repository secrets and copy the selected files into `.github/workflows/` using an account authorized to manage workflows.
