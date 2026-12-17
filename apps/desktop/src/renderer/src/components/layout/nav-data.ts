import type { Line } from "@gravity/core";
import {
  CreditCard,
  Activity,
  BarChart3,
  CalendarCheck,
  FileText,
  FolderOpen,
  Gauge,
  Link2,
  ListOrdered,
  MessageCircle,
  MessageSquare,
  PenLine,
  Rocket,
  Search,
  Send,
  Settings as SettingsIcon,
  ShieldCheck,
  Workflow,
} from "lucide-react";

export type Page =
  | "chat"
  | "command"
  | "diagnosis"
  | "strategy"
  | "topics"
  | "accounts"
  | "workshop"
  | "canvas"
  | "review"
  | "assets"
  | "calendar"
  | "queue"
  | "autopublish"
  | "data"
  | "comments"
  | "weekly"
  | "billing"
  | "settings";

export interface NavItem {
  id: Page;
  label: string;
  searchTerms?: string;
  icon: typeof Search;
  /** 仅指定轨道显示(技术方案 §3.11 轨道自适应 IA) */
  lines?: Line[];
}

/** 主导航「工作空间」(设计交付文档 §6.3) */
export const PRIMARY_NAV: NavItem[] = [
  { id: "chat", label: "工作台", searchTerms: "指挥中心 对话 任务进度 最近动态", icon: MessageSquare },
  { id: "strategy", label: "定位与规划", searchTerms: "产品诊断 增长策略 赛道 账号定位", icon: Rocket },
  { id: "topics", label: "热点发现", icon: Search },
  { id: "workshop", label: "内容生产", icon: PenLine },
];

/** 首屏保留高频一级入口（工作台 / 创作画布 / 审核中心 / 素材库 / 数据中心 / 设置）；其余进「全部工具」。 */
export const QUICK_NAV: NavItem[] = [
  { id: "chat", label: "工作台", icon: MessageSquare },
  { id: "canvas", label: "创作画布", searchTerms: "画布 节点 分镜 视频 工作流", icon: Workflow },
  { id: "review", label: "审核中心", searchTerms: "内容审核 合规检查 待审", icon: ShieldCheck },
  { id: "assets", label: "素材库", icon: FolderOpen },
  { id: "data", label: "数据中心", icon: BarChart3 },
  { id: "settings", label: "设置", icon: SettingsIcon },
];

/** 内容生产的子模块(点开内容生产后可见) */
export const WORKSHOP_CHILDREN: NavItem[] = [
  { id: "workshop", label: "内容工坊", icon: PenLine },
  { id: "canvas", label: "创作画布", searchTerms: "画布 节点 分镜 视频 工作流", icon: Workflow },
  { id: "review", label: "内容审核中心", icon: ShieldCheck },
  { id: "assets", label: "素材库", icon: FolderOpen },
];

/** 运营模块(设计交付文档 §6.4):点击展开子项 */
export const OPS_GROUPS: { key: string; label: string; icon: typeof Search; children: NavItem[] }[] = [
  {
    key: "publish",
    label: "发布管理",
    icon: Send,
    children: [
      { id: "calendar", label: "发布日历", icon: CalendarCheck },
      // 这一页现在是**台账**(一行一篇内容,记录与尝试收在里面);「自动发布」的策略与调度
      // 是另一页(见 docs/41 的拆页决定)—— 那个入口加在它下面。
      { id: "queue", label: "发布台账", icon: ListOrdered },
    ],
  },
  {
    key: "data",
    label: "数据洞察",
    icon: Activity,
    children: [
      { id: "data", label: "数据中心", icon: BarChart3 },
      { id: "weekly", label: "AI 周报", icon: FileText },
    ],
  },
  {
    key: "system",
    label: "系统设置",
    icon: SettingsIcon,
    children: [
      { id: "autopublish", label: "自动发布", icon: ShieldCheck },
      { id: "settings", label: "设置", icon: SettingsIcon },
      { id: "billing", label: "订阅与账单", icon: CreditCard },
      { id: "accounts", label: "媒体账号中心", icon: Link2 },
    ],
  },
];

/** 侧栏的三个工作模块；搜索与页面定位复用这一份归属。 */
export const SIDEBAR_GROUPS = [
  { key: "planning", label: "规划与洞察", icon: Gauge, items: [...PRIMARY_NAV.filter(item => item.id !== "workshop"), ...OPS_GROUPS.find(group => group.key === "data")!.children] },
  { key: "content", label: "内容与发布", icon: PenLine, items: [...WORKSHOP_CHILDREN, ...OPS_GROUPS.find(group => group.key === "publish")!.children] },
  { key: "system", label: "系统与账号", icon: SettingsIcon, items: OPS_GROUPS.find(group => group.key === "system")!.children },
] as const;

/**
 * 已下架、但**代码与数据全部保留**的页面(2026-09-21)。
 *
 * **为什么下架**:评论的浏览器自动读取(「读评论」)在真机上被小红书**安全验证**拦下。
 * 实测经过:导航成功、笔记都渲染出来了 → 页面被风控页替换(「为了你的账号安全…」)
 * → 适配器 5 秒内点不到评论入口 → 按 `xiaohongshu.ts` 的空页分支返回 0 条
 * → 界面只说「可能这条笔记确实还没有评论」。用户看到的现象是「点了没反应」,
 * 排查成本很高。细节见 `pages/CommentsCenter.tsx` 头部的「下架记录」与
 * `docs/2026-09-21-评论模块交接.md` 的已知坑 #2。
 *
 * **重新接入口之前必须先解决风控**,否则接回去还是同样的结果 —— 只是再骗一次用户。
 *
 * **怎么下架的**:从这个文件移出即从 Sidebar 消失、命令面板也搜不到;但 `id` 仍留在
 * `Page` 联合里,页面组件、IPC、聚类 / 手动录入 / 洞察回流全部原样可用
 * (手动录入是目前唯一真机验证过、可用的评论录入路径)。
 *
 * ⚠️ `Page` 有这一项而导航里没有 —— 所以 `WeeklyReport` 的 `PAGE_LABELS`
 * (`Record<Page, string>`)必须显式带上本数组,否则缺键编译不过。
 */
export const HIDDEN_NAV: NavItem[] = [
  { id: "command", label: "工作台", icon: Gauge },
  { id: "diagnosis", label: "定位与规划 · 产品诊断", icon: BarChart3 },
  { id: "comments", label: "评论与互动", icon: MessageCircle },
];

/** 按 title 查找当前 page 所在的分组:Sidebar 的 auto-expand 副作用依赖此 */
export function groupOfPage(page: Page): string | undefined {
  return SIDEBAR_GROUPS.find(group => group.items.some(item => item.id === (page === 'diagnosis' ? 'strategy' : page === 'command' ? 'chat' : page)))?.key;
}

/** 搜索/命令面板的快捷行动(真实 chat preset,不伪造功能) */
export const QUICK_ACTIONS: { label: string; hint: string; preset: string }[] = [
  { label: "今天先做什么", hint: "对话", preset: "结合当前进度，告诉我今天最值得推进的一件事。" },
  { label: "先聊聊我的产品", hint: "对话", preset: "请先了解我的产品，一次只问一个必要问题。" },
];
