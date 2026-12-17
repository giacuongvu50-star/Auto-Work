import LogoMark from "../components/layout/LogoMark";
import {
  ArrowRight,
  BarChart3,
  Check,
  LineChart,
  Mail,
  MessageSquare,
  PenLine,
  Rocket,
  ShieldCheck,
  Sparkles,
  Target,
  UserPlus,
} from "lucide-react";
import { CHANNEL_LABELS, CHANNELS } from "@gravity/core";
import type { Channel } from "@gravity/core";

type WelcomeProps = {
  onLogin: () => void;
  onSignup: () => void;
};

const Logo = LogoMark;

interface Feature {
  icon: typeof Target;
  title: string;
  desc: string;
}

const FEATURES: Feature[] = [
  {
    icon: Target,
    title: "产品诊断",
    desc: "上传产品资料,30 秒拿到「就绪度评分」+ 风险点 + 优化方向。",
  },
  {
    icon: Rocket,
    title: "定位与规划",
    desc: "基于诊断与定位生成可执行的 7 天内容安排,主题 / 渠道 / 节奏全配好。",
  },
  {
    icon: PenLine,
    title: "内容工坊",
    desc: "围绕每天的任务一键生成小红书 / 知乎 / B 站 / 抖音的初稿。",
  },
];

interface Step {
  num: string;
  title: string;
  desc: string;
}

const STEPS: Step[] = [
  { num: "01", title: "建档", desc: "告诉 AI 你的产品 / 个人方向" },
  { num: "02", title: "诊断", desc: "对 A 线看产品就绪度,对 B 线看赛道匹配" },
  { num: "03", title: "策略", desc: "生成可执行的内容节奏与渠道优先级" },
  { num: "04", title: "排期", desc: "沿用30天方向，每周安排具体任务" },
  { num: "05", title: "内容", desc: "一键生成各平台初稿,你审过再发" },
  { num: "06", title: "发布", desc: "统一排程,多平台按计划发出" },
  { num: "07", title: "复盘", desc: "数据回灌,每条结论变成下一次的依据" },
];

/** 渠道图标是展示层的事,本地维护;键类型用 Channel,新增渠道时会编译报错,
 *  逼着补一个图标,而不是静默少展示一个。渠道名与数量从 core 的枚举派生。 */
const CHANNEL_ICONS: Record<Channel, typeof PenLine> = {
  xiaohongshu: PenLine,
  zhihu: MessageSquare,
  bilibili: BarChart3,
  douyin: LineChart,
};

const CHANNEL_CARDS = CHANNELS.map((c) => ({ name: CHANNEL_LABELS[c], icon: CHANNEL_ICONS[c] }));

/** 欢迎页 / 着陆页(品牌紫体系):Hero + 特性 + 工作流 + 渠道 + 证言 + 登录入口。
 * 全部 Tailwind,弃用旧 green preauth.css(其他认证页仍用,后续单独迁移)。 */
export default function Welcome({ onLogin, onSignup }: WelcomeProps) {
  return (
    <div className="min-h-screen bg-[#f8f6fb] text-[#281c35]">
      {/* ── 顶部导航 ── */}
      <header className="sticky top-0 z-10 border-b border-[#e7ddf0]/60 bg-[#f8f6fb]/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <Logo size={28} />
            <span className="text-[15px] font-semibold tracking-tight">引力场 Gravity</span>
          </div>
          <nav className="hidden items-center gap-7 text-[13px] text-muted-foreground md:flex">
            <a className="hover:text-foreground" href="#features">特性</a>
            <a className="hover:text-foreground" href="#workflow">工作流</a>
            <a className="hover:text-foreground" href="#channels">平台</a>
          </nav>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onLogin}
              className="rounded-md px-3 py-1.5 text-[13px] font-medium text-[#281c35] hover:bg-[#fcfaff]"
            >
              登录
            </button>
            <button
              type="button"
              onClick={onSignup}
              className="rounded-md bg-[#7c3aed] px-3 py-1.5 text-[13px] font-medium text-white hover:bg-[#6d28d9]"
            >
              注册
            </button>
          </div>
        </div>
      </header>

      {/* ── Hero ── */}
      <section
        className="relative overflow-hidden"
        style={{
          background:
            "radial-gradient(circle at 20% 35%, rgba(124,58,237,.18), transparent 40%), radial-gradient(circle at 80% 80%, rgba(217,70,239,.12), transparent 40%), #f8f6fb",
        }}
      >
        <div
          aria-hidden
          className="absolute inset-0 bg-[linear-gradient(rgba(124,58,237,.04)_1px,transparent_1px),linear-gradient(90deg,rgba(124,58,237,.04)_1px,transparent_1px)] bg-[size:42px_42px] pointer-events-none"
        />
        <div className="relative mx-auto max-w-5xl px-6 pb-20 pt-24 text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#7c3aed]/30 bg-white/60 px-3 py-1 text-[11px] font-medium text-[#6d28d9]">
            <Sparkles className="size-3" /> 内测版可试用
          </span>
          <h1 className="mt-6 text-[52px] font-bold leading-[1.1] tracking-[-0.025em] text-[#281c35] md:text-[64px]">
            让每一次发布,
            <br />
            都成为下一次增长的依据。
          </h1>
          <p className="mx-auto mt-6 max-w-[640px] text-base leading-[1.8] text-muted-foreground">
            适配「推广我的产品」「从零起一个号」两条轨道。
            从诊断、策略、每日内容任务到数据复盘,带着你完成 30 天冷启动。
          </p>

          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <button
              type="button"
              onClick={onLogin}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#7c3aed] px-6 py-3 text-[15px] font-semibold text-white shadow-[0_8px_18px_rgba(76,29,149,.18)] transition-colors hover:bg-[#6d28d9] sm:w-auto"
            >
              <Mail className="size-4" />
              邮箱登录
              <ArrowRight className="size-4" />
            </button>
            <button
              type="button"
              onClick={onSignup}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#e7ddf0] bg-white px-6 py-3 text-[15px] font-medium text-[#281c35] transition-colors hover:bg-[#fcfaff] sm:w-auto"
            >
              <UserPlus className="size-4" />
              创建账号
            </button>
          </div>

          <p className="mt-4 text-[11px] text-muted-foreground">
            登录即表示同意服务条款与隐私政策 · 本地存储,数据不出你的电脑
          </p>
        </div>
      </section>

      {/* ── 特性 ── */}
      <section id="features" className="mx-auto max-w-5xl px-6 py-16">
        <h2 className="text-center text-[28px] font-bold tracking-[-0.02em] text-[#281c35]">一个可信的闭环</h2>
        <p className="mx-auto mt-3 max-w-[600px] text-center text-[14px] text-muted-foreground">
          产品诊断 → 策略 → 执行计划 → 内容生成 → 发布 → 数据复盘。每一步都给下一步的依据,不是黑盒。
        </p>
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          {FEATURES.map((f) => (
            <div
              key={f.title}
              className="rounded-2xl border border-[#e7ddf0] bg-white p-6 shadow-[0_4px_14px_rgba(66,42,98,.04)]"
            >
              <div className="grid size-10 place-items-center rounded-xl bg-[#eee7ff] text-[#6d28d9]">
                <f.icon className="size-5" />
              </div>
              <h3 className="mt-4 text-[16px] font-semibold">{f.title}</h3>
              <p className="mt-2 text-[13px] leading-[1.7] text-muted-foreground">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── 工作流 ── */}
      <section id="workflow" className="bg-white/60 py-16">
        <div className="mx-auto max-w-6xl px-6">
          <h2 className="text-center text-[28px] font-bold tracking-[-0.02em] text-[#281c35]">7 步冷启动</h2>
          <p className="mx-auto mt-3 max-w-[600px] text-center text-[14px] text-muted-foreground">
            从建档到复盘,每一步独立可验证,前一步产出是后一步的输入。
          </p>
          <div className="mt-10 grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-7">
            {STEPS.map((s) => (
              <div
                key={s.num}
                className="rounded-xl border border-[#e7ddf0] bg-white p-4"
              >
                <div className="text-[11px] font-semibold tracking-wider text-[#7c3aed]">{s.num}</div>
                <div className="mt-1.5 text-[14px] font-semibold text-[#281c35]">{s.title}</div>
                <p className="mt-1.5 text-[11px] leading-[1.5] text-muted-foreground">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── 渠道 + 证言 ── */}
      <section id="channels" className="mx-auto max-w-5xl px-6 py-16">
        <h2 className="text-center text-[28px] font-bold tracking-[-0.02em] text-[#281c35]">
          {CHANNEL_CARDS.length} 大平台一站发出
        </h2>
        <p className="mx-auto mt-3 max-w-[600px] text-center text-[14px] text-muted-foreground">
          每个平台的内容风格自动适配 —— 小红书的种草、知乎的硬核、B 站的人格化,都按平台调过初稿。
        </p>
        <div className="mt-10 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-6">
          {CHANNEL_CARDS.map((c) => (
            <div
              key={c.name}
              className="flex flex-col items-center gap-2 rounded-xl border border-[#e7ddf0] bg-white px-3 py-4"
            >
              <c.icon className="size-6 text-[#7c3aed]" />
              <span className="text-[12px] font-medium text-[#281c35]">{c.name}</span>
            </div>
          ))}
        </div>

        <blockquote className="mx-auto mt-14 max-w-[640px] rounded-2xl border border-[#e7ddf0] bg-white p-8 text-center">
          <p className="text-[15px] italic leading-[1.7] text-[#5b556d]">
            “以前我们每天都在运营,现在我们终于是在经营增长。”
          </p>
          <footer className="mt-3 text-[12px] text-muted-foreground">
            — 2 人 AI 产品团队,上海
          </footer>
        </blockquote>
      </section>

      {/* ── 底部 CTA ── */}
      <section
        className="py-16 text-center"
        style={{
          background:
            "linear-gradient(145deg, #f4efff 0%, #f8f6fb 60%, #fbf8fe 100%)",
        }}
      >
        <div className="mx-auto max-w-2xl px-6">
          <ShieldCheck className="mx-auto size-7 text-[#7c3aed]" />
          <h2 className="mt-4 text-[26px] font-bold tracking-[-0.02em] text-[#281c35]">
            数据本地私有 · 不上传服务器
          </h2>
          <p className="mt-3 text-[14px] leading-[1.8] text-muted-foreground">
            当前版本的所有内容、计划、聊天记录都保存在你自己的电脑上。
            不依赖任何云端账号即可完成 30 天冷启动。
          </p>
          <button
            type="button"
            onClick={onLogin}
            className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#7c3aed] px-6 py-3 text-[14px] font-semibold text-white shadow-[0_8px_18px_rgba(76,29,149,.18)] transition-colors hover:bg-[#6d28d9]"
          >
            <Check className="size-4" /> 已有账号,登录
            <ArrowRight className="size-4" />
          </button>
        </div>
      </section>

      {/* ── Footer ── */}
      <footer className="border-t border-[#e7ddf0] py-6 text-center text-[11px] text-muted-foreground">
        <div className="mx-auto max-w-6xl px-6">
          引力场 Gravity · 内测版 · 文档与源码见仓库
        </div>
      </footer>
    </div>
  );
}