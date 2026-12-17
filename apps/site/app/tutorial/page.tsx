import Link from "next/link";
import { ArrowRight, Download, Sparkles } from "lucide-react";

export const metadata = {
  title: "使用教程 · 引力场 Gravity",
  description: "了解如何下载安装、建立档案、绑定媒体账号、审核发布内容并查看数据。",
};

const steps = [
  { number: "01", title: "下载并登录客户端", copy: "选择适合设备的安装包。注册和登录在客户端完成，官网无需创建工作台账号。" },
  { number: "02", title: "建立产品或起号档案", copy: "在工作台填写定位、目标用户和当前目标，再通过对话完成诊断与增长策略。" },
  { number: "03", title: "连接媒体账号", copy: "在「媒体账号中心」逐个绑定渠道账号，核对主页与身份；已有作品可按账号导入。" },
  { number: "04", title: "确认内容与排期", copy: "在内容工坊准备草稿，进入审核中心确认内容，然后在发布日历安排时间。" },
  { number: "05", title: "查看数据并继续调整", copy: "数据中心按媒体账号和作品查看可用指标。缺失数据会单独标记，可采集或人工回填。" },
];

export default function TutorialPage() {
  return (
    <div className="gravity-final-site">
      <header className="gravity-final-nav">
        <Link className="gravity-final-brand" href="/"><span>◇</span> Gravity</Link>
        <nav aria-label="官网导航">
          <Link href="/">首页</Link><Link href="/download">下载</Link><Link aria-current="page" href="/tutorial">使用教程</Link><Link href="/changelog">更新日志</Link><Link href="/privacy-policy">隐私政策</Link>
        </nav>
      </header>
      <main className="gravity-final-main gravity-final-tutorial">
        <section className="gravity-final-tutorial-hero">
          <div><span className="gravity-final-eyebrow">GETTING STARTED</span><h1>从下载客户端，<br /><em>到完成第一次复盘。</em></h1><p>跟着这五步建立工作空间。每个步骤都能在客户端对应页面找到。</p><Link className="gravity-final-primary" href="/download"><Download size={17} /> 下载客户端</Link></div>
          <aside><Sparkles size={24} /><strong>先从产品诊断开始</strong><p>产品档案和目标明确后，再连接账号、创作内容和安排发布，后续数据才有清楚的归属。</p></aside>
        </section>
        <section className="gravity-final-tutorial-steps"><div className="gravity-final-section-title"><div><span className="gravity-final-eyebrow">YOUR WORKFLOW</span><h2>五步完成第一次工作流</h2></div></div><div>{steps.map((step) => <article key={step.number}><span>{step.number}</span><h3>{step.title}</h3><p>{step.copy}</p></article>)}</div></section>
        <section className="gravity-final-cta"><div><span className="gravity-final-eyebrow">READY TO START?</span><h2>打开客户端，开始建立你的工作空间。</h2><p>所有账号绑定与内容操作都在客户端中完成。</p></div><Link className="gravity-final-primary" href="/download">前往下载 <ArrowRight size={17} /></Link></section>
      </main>
      <footer className="gravity-final-footer"><span>◇ Gravity</span><div><Link href="/">首页</Link><Link href="/download">下载</Link><Link href="/privacy-policy">隐私政策</Link></div><small>© 2026 引力场 Gravity</small></footer>
    </div>
  );
}
