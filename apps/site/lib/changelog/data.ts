/**
 * 更新日志数据 —— 上线对外透明性,产品透明性 + 内部 dogfooding 反馈循环。
 *
 * 数据维护策略(M1 阶段,owner 手写):
 * - 每个 release 一个 entry,倒序排列
 * - version 跟 git tag 一致
 * - date 用 ISO 8601
 * - 三个固定段:新增 / 修复 / 已知问题(M3 决定是否加「计划中」)
 *
 * 升级路径(M3):
 * - 接 site content 管理后台,owner 在 /admin 写完即时生效(跟现有公告一致的
 *   动态渲染模式 `export const dynamic = "force-dynamic"`)
 * - 自动从 PR title / label 抓首版(M3 不做,避免生成噪音)
 */

export interface ChangelogEntry {
  version: string;
  date: string;
  highlights?: string[];
  added: string[];
  fixed?: string[];
  known?: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "0.2.0",
    date: "2026-09-10",
    highlights: [
      "插件 0.2.0 接通:浏览器插件 0.2.0 升级到 account-v1 协议,本人主页真实指标(粉丝/关注/笔记数/总获赞)经双重身份核对后写回服务端",
      "M2 分发基础就位:electron-builder 三平台打包(dmg / nsis / AppImage)+ electron-updater 自动更新通道,Owner 配 cert + secrets 即可出 release",
    ],
    added: [
      "feat(collection): 浏览器插件 0.2.0 account-v1 协议 — 本人主页真实指标 + 双重身份核对(PR #271)",
      "feat(dist): electron-builder + electron-updater + release workflow,Owner 配 cert + secrets 即可出 release(PR #207 拣回,#276)",
      "fix(diagnosis): 诊断跳转目标修正 — pricing / positioning / other 跳工作台 ProfileCard 自动开编辑 + 滚到字段(PR #273)",
      "fix(plan): PlanBoard 在 plan 在但 tasks=0 时显示显式空状态卡 + 「重新生成任务」按钮(PR #275)",
      "test(extension): 发布 IPC 契约测试 7 case,补 happy / fail path 之外的形状 / 时序 / 并发 / 断连保护(PR #279)",
      "test(site): 服务端测试覆盖审计 + 补 strategies/[id] PATCH + accounts/[id] PATCH 跨档案保护测试(PR #277)",
      "feat(accounts): Settings 加反馈入口,mailto 唤起本地邮件 + 自动附带 app 版本 / OS / 账号(M1 验证反馈闭环,PR #281)",
    ],
    fixed: [
      "fix(accounts): 刷新失败文案不再误标「selector 失效」—— 账号刷新改走 extension 路径后,这条文案是 dead code(PR #274)",
      "fix(diagnosis+accounts): dogfooding 反馈两处(per-accounts msg + area 默认跳转,PR #272)",
    ],
    known: [
      "M2 真实账号 dogfooding 验收待跑(代码 ready,owner 跑 2 周,见 docs/11)",
      "B 线缺真人设载体(mock persona 是短期解,见 docs/10)",
      "xhs creator backend selector 偶发失效,需真账号失败时由插件上报,服务端加监控(roadmap M3)",
      "docs: 真账号 dogfooding 7-step runbook + Owner 上线 checklist 30 项 + 法务三件套初稿(PR #278 #280 待合 — 内容已 ready,等评审通过后正式列入 v0.2.0.1 patch)",
    ],
  },
  {
    version: "0.1.0",
    date: "2026-09-09",
    highlights: [
      "M1 闭环:30 天冷启动 pipeline 全功能完成 —— 档案 / 诊断 / 策略 / 30 天计划 / 内容生成 / 发布助手 / 数据回填 / 周复盘",
      "6 大平台账号中心 + 安全风险告知(发布前强制同意),自动降级:连续失败 5 次自动停用账号并关全局开关",
    ],
    added: [
      "feat(accounts): M1 真绑定流程 —— 扫码 + 写真实 cookie(PR #256)",
      "feat(accounts): 读账号级数据(粉丝 / 关注 / 笔记数 / 总获赞)(PR #254)",
      "feat(accounts): 真删账号 2 步流程(停用 → 永久删除,顺带清 cookie,PR #255)",
      "feat(accounts): 加「重试绑定」按钮(autoDisabled 账号复用 cookie profileDir 重跑 M1,PR #270)",
      "feat(diagnosis): LLM 输出 suggestionAction —— 诊断建议一键跳转 Y 路线(PR #265)",
      "feat(strategy): 增长策略可编辑 + 重生成(行内 form + tag editor,PR #258)",
      "feat(strategy): channel priority 拖拽排序(@dnd-kit/sortable,PR #264)",
      "feat(plans): PlanBoard 加「清空任务」按钮(plan 保留,可重生成,PR #260)",
      "feat(content): 加 content.remove 全链路(API 模式接服务端 DELETE,PR #262)",
      "feat(weekly-report): 决策可执行跳转(reviewAction 字段 + 8 个 route 白名单,PR #257)",
      "feat(publishing): 插件一键发布图文并回传平台状态(PR #266)",
      "feat(commander): 增长健康度面板 incomplete 状态加跳转按键(PR #267)",
      "feat(collection): macOS 采集宿主与安全本机通信(PR #259)",
      "feat(video): VideoProvider 完整栈 —— 配额系统 + IPC 动态构造(PR #263)",
    ],
    fixed: [
      "fix(chat): 长工具执行期间每 10s 发心跳 + 60s 流超时重置(评审 #154 真实 dogfooding)",
      "fix(plan):strategy / plan stale banner + 显式重算(PR #239)",
    ],
  },
  {
    version: "0.0.1",
    date: "2026-08-13",
    highlights: [
      "M1 起步:产品档案 / 个人档案 + 双轨 Onboarding + 诊断 + 赛道推荐 + 30 天计划基础",
      "本地 mock 模式跑通全流程,DeepSeek BYOK Key 加密存储",
    ],
    added: [
      "feat: pnpm monorepo + Electron + Vite + React + shadcn/ui 骨架",
      "feat: SQLite + Drizzle 数据层(本地模式,API 模式可选 GRAVITY_API_URL 切云端)",
      "feat: 双轨 Onboarding —— 「推广我的产品」/「从零起一个号」",
      "feat: A 线产品档案(URL 抓取建档)+ 产品诊断(LLM 评估 ready / risky / not_ready)",
      "feat: B 线个人档案(对话收集)+ 赛道库 21 个内置赛道 + AI 推荐 2-3 个",
      "feat: 策略卡(A)/ 定位方案(B)+ 30 天计划(LLM 出题,人工 review)",
      "feat: 内容生成 —— 小红书 / 知乎 / B站脚本 / 公众号(引用档案 + 真实素材 + 合规检查)",
      "feat: 真实素材库(本地路径 + 档案隔离)",
      "feat: 发布助手第三档(复制 + 图包 + 直达入口 + 记录链接 + UTM)",
      "feat: 数据回填 + 周复盘(对话式 5 分钟仪式)→ 计划调整",
      "feat: 合规层(极限词 / AI 标识 / 软文红线)",
      "feat: BYOK DeepSeek V4 Key 加密存储(settings 表 + safeStorage)",
      "feat: 官网(首页 / 下载页 / 管理后台 /admin)",
    ],
    known: [
      "暂无真账号 dogfooding 验收",
      "B 线缺真人设载体(roadmap 开放决策 3)",
      "服务端数据迁移未启动(roadmap 决策 10,M2 阶段完成)",
    ],
  },
];
