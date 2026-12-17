import { useCallback, useEffect, useState } from "react";
import "./weekly-report-highlights.css";
import LoadErrorBar from "@/components/LoadErrorBar";
import type { WeeklyReview } from "@gravity/core";
import { ArrowRight, Check, Copy, Download, Loader2, Sparkles, BookOpen, Compass, Lightbulb, CalendarDays, BarChart3, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { HIDDEN_NAV, OPS_GROUPS, PRIMARY_NAV, WORKSHOP_CHILDREN, type Page } from "@/components/layout/nav-data";
import { copyTextToClipboard } from "@/lib/formatPublishCopy";
import { buildWeeklyReportFilename, formatWeeklyReportMarkdown } from "@/lib/formatWeeklyReportMarkdown";

const REPORT_SECTIONS = [{ id:"overview",label:"本周概览",description:"目标、进展与关键判断",Icon:BookOpen },{ id:"findings",label:"值得继续的内容",description:"证据、经验与验证方向",Icon:Lightbulb },{ id:"next",label:"下一周行动",description:"优先级、时点与完成标准",Icon:Compass }] as const;
type ReportSection = typeof REPORT_SECTIONS[number]["id"];

/** AI 周报:周度结论 / 放大项 / 调整项 / 新实验 / 优化计划 */
export default function WeeklyReport({ onNavigate }: { onNavigate: (page: Page) => void }) {
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reviews, setReviews] = useState<WeeklyReview[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = reviews.find((review) => review.id === selectedId) ?? reviews[0];
  const [activeSection, setActiveSection] = useState<ReportSection>("overview");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [exportingMd, setExportingMd] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const rows = (await window.gravity.review.list()) as WeeklyReview[];
      setReviews(rows);
      setLoadError(null);
      return rows;
    } catch (err) {
      // 区分「加载失败」与「数据为空」:失败时给出提示与重试,不静默展示空列表(issue #56)
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function generate() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const r = (await window.gravity.review.generate()) as { ok: boolean; error?: string };
      if (!r.ok) setMessage(r.error ?? "生成失败");
      const rows = await refresh();
      if (r.ok && rows?.length) { setSelectedId(rows[0].id); setActiveSection("overview"); setMessage("本周周报已生成，可切换三个部分查看。"); }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function copyMarkdown() {
    if (!selected) return;
    const md = formatWeeklyReportMarkdown(selected);
    const ok = await copyTextToClipboard(md);
    if (ok) {
      setCopied(true);
      setMessage("已复制本周复盘 Markdown，可直接粘贴至飞书、Notion 或周会文档。");
      window.setTimeout(() => setCopied(false), 2200);
    } else {
      setMessage("复制失败，请检查系统剪贴板权限或尝试导出 .md 文件。");
    }
  }

  async function exportMarkdown() {
    if (!selected || exportingMd) return;
    setExportingMd(true);
    try {
      const content = formatWeeklyReportMarkdown(selected);
      const defaultName = buildWeeklyReportFilename(selected.weekStart);
      const res = await window.gravity.review.exportMarkdown({ defaultName, content });
      if (!res.canceled && res.savedPath) {
        setMessage(`已导出周报 Markdown：${res.savedPath}`);
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "导出 Markdown 失败");
    } finally {
      setExportingMd(false);
    }
  }

  const findings = (Array.isArray(selected?.findings) ? selected.findings : []).filter(f => typeof f === "string" && f.trim());
  const decisions = (Array.isArray(selected?.decisions) ? selected.decisions : []).filter(d => d && typeof d.target === "string" && typeof d.reason === "string" && d.target !== "");
  const currentSection = REPORT_SECTIONS.find(section => section.id === activeSection)!;

  return (
    <div className="gravity-content-page gravity-weekly-page gravity-report-redesign">
      {loadError && <LoadErrorBar message={loadError} onRetry={() => void refresh()} />}
      <div className="gravity-report-heading">
        <div><h1>把这一周，带向下一周</h1><p>从概览到判断，再到可执行的行动。</p></div>
        <div className="flex flex-wrap items-center gap-2">
          {selected && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void copyMarkdown()}
                title="复制整篇周报为 Markdown 文本"
              >
                {copied ? <Check className="size-4 text-emerald-600" /> : <Copy className="size-4" />}
                {copied ? "已复制周报" : "复制周报"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={exportingMd}
                onClick={() => void exportMarkdown()}
                title="导出本周复盘为 .md 文件"
              >
                {exportingMd ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                导出 .md
              </Button>
            </>
          )}
          <Button onClick={() => void generate()} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}{busy ? "正在分析并生成周报…" : "生成本周复盘"}
          </Button>
        </div>
      </div>
      {message && <div role="status" className="gravity-report-message">{message}</div>}
      {!selected ? <Card><CardContent className="gravity-report-empty"><BookOpen size={40}/><h2>{loadError ? "周报暂时无法读取" : "第一份复盘，从真实进展开始"}</h2><p>还没有周报。在数据中心通过插件读取并保存数据后，点击「生成本周复盘」。本周采集到的历史作品也会纳入分析。</p><Button variant="outline" onClick={() => onNavigate("data")}>前往数据中心 <ArrowRight size={16}/></Button></CardContent></Card> : <>
        <div className="gravity-report-snapshot">
          <label>历史周报<select aria-label="历史周报" value={selected.id} onChange={event => { setSelectedId(event.target.value); setActiveSection("overview"); }}>{reviews.map(review => <option key={review.id} value={review.id}>{review.weekStart} 起 · {new Date(review.createdAt).toLocaleString("zh-CN")}</option>)}</select></label>
          <span>本周概览 <ArrowRight size={14}/> 值得继续 <ArrowRight size={14}/> 下一周行动</span>
          <small>生成于 <time>{new Date(selected.createdAt).toLocaleString("zh-CN")}</time></small>
        </div>
        <nav className="gravity-report-tabs" aria-label="周报目录">
          {REPORT_SECTIONS.map((section,index) => <button key={section.id} type="button" aria-pressed={activeSection === section.id} aria-controls={`weekly-${section.id}`} onClick={() => setActiveSection(section.id)}>
            <span className="gravity-report-step" aria-hidden="true">0{index+1} / {['REVIEW','DISCOVER','NEXT'][index]}<section.Icon size={19}/></span>
            <strong>{section.label}</strong><small>{section.description}</small><ArrowRight className="gravity-report-tab-arrow" size={18} aria-hidden="true"/>
          </button>)}
        </nav>
        <p className="sr-only" role="status">当前显示：{currentSection.label}</p>
        <div className="gravity-report-columns">
          <article className="gravity-report-body" key={selected.id + activeSection} aria-busy={busy}>
            <header className="gravity-report-body-heading"><span><CalendarDays size={16}/> {selected.weekStart} 起 · 每周创作复盘</span><h2>{currentSection.label}</h2><p>{activeSection === 'overview' ? '从真实进展出发，看清这一周的重点与不足。' : activeSection === 'findings' ? '把观察变成经验，让下一次创作有据可循。' : '聚焦最值得推进的事情，让复盘落到执行。'}</p></header>
            <section id="weekly-overview" hidden={activeSection !== "overview"}>
              {selected.nextWeekFocus && <blockquote className="gravity-report-quote"><span>这一周，带走的方向</span><ReportEmphasis text={selected.nextWeekFocus}/></blockquote>}
              <ReportProse text={selected.summary}/>
              <div className="gravity-report-continue"><Button onClick={() => setActiveSection("findings")}>继续阅读 <ArrowRight size={16}/></Button><Button variant="ghost" onClick={() => setActiveSection("next")}>查看下一周行动 <ArrowRight size={16}/></Button></div>
            </section>
            <section id="weekly-findings" hidden={activeSection !== "findings"}>
              <div className="gravity-report-observations">{findings.map((finding,index) => <div className="gravity-report-observation" key={index}><span><Lightbulb size={18}/> 观察 {index+1}</span><ReportProse text={finding} fallbackTitle="内容观察与验证"/></div>)}</div>
              {!findings.length && <p>这份历史周报没有记录具体发现，可重新生成完整复盘。</p>}
              <div className="gravity-report-continue"><Button onClick={() => setActiveSection("next")}>把观察变成行动 <ArrowRight size={16}/></Button></div>
            </section>
            <section id="weekly-next" hidden={activeSection !== "next"}>
              {selected.nextWeekFocus && <blockquote className="gravity-report-quote"><ReportEmphasis text={selected.nextWeekFocus}/></blockquote>}
              <div className="gravity-review-decisions">{(Array.isArray(selected.decisions) ? selected.decisions : []).filter(d => d && typeof d.target === "string" && typeof d.reason === "string" && d.target !== "").map((decision, index) => {
                const action = decision.reviewAction;
                const route = action && isReviewRoute(action.route) ? action.route : null;
                return <div key={index} className={decision.priority === 1 ? "gravity-weekly-priority-action" : undefined}><div>{decision.priority === 1 && <span className="gravity-weekly-marker">优先执行</span>}<strong>{decision.action === "keep" ? "保持" : decision.action === "stop" ? "停止" : decision.action === "increase" ? "加大" : "调整"} · {decision.target}</strong><p className="selectable"><ReportEmphasis text={decision.reason}/></p>{(decision.priority || decision.timing || decision.successCriterion) && <dl className="gravity-weekly-action-details">{decision.priority && <div><dt>优先级</dt><dd>P{decision.priority}</dd></div>}{decision.timing && <div><dt>执行时间</dt><dd><ReportEmphasis text={decision.timing}/></dd></div>}{decision.successCriterion && <div><dt>完成标准</dt><dd><ReportEmphasis text={decision.successCriterion}/></dd></div>}</dl>}</div>{route && <Button size="sm" variant="outline" onClick={() => onNavigate(route)} title={`跳转到${pageLabel(route)}`}>{action!.label}<ArrowRight className="size-3" /></Button>}</div>;
              })}</div>
              <Button variant="outline" onClick={() => onNavigate("calendar")}>查看内容计划 <ArrowRight /></Button>

              {!decisions.length && <p>这份周报尚未记录具体行动，可重新生成复盘或前往内容计划安排。</p>}
            </section>
            <footer className="gravity-report-footnote">这份复盘使用生成时已保存的数据；缺少采集记录时，结论需要结合实际表现核对。</footer>
          </article>
          <aside className="gravity-report-sidebar">
            <section className="gravity-report-sidecard"><header><h2>这份周报的几个数字</h2><p>来自当前所选周报</p></header><dl className="gravity-report-counts"><div><dt>发现与经验</dt><dd>{findings.length}<small> 项</small></dd></div><div><dt>调整决策</dt><dd>{decisions.length}<small> 项</small></dd></div><div><dt>优先行动</dt><dd>{decisions.filter(d => d.priority === 1).length}<small> 项</small></dd></div></dl></section>
            <section className="gravity-report-sidecard"><header><h2>从哪得出这些判断</h2><p>回到实际记录，核对复盘依据</p></header><div className="gravity-report-evidence">{[{route:'data' as const,title:'作品指标',detail:'阅读、互动与渠道表现',Icon:BarChart3},{route:'calendar' as const,title:'计划完成情况',detail:'对照排期与任务状态',Icon:CalendarDays},{route:'queue' as const,title:'内容主题',detail:'回看发布记录与具体作品',Icon:FileText}].map(item => <button key={item.route} type="button" onClick={() => onNavigate(item.route)}><item.Icon size={23}/><span><strong>{item.title}</strong><small>{item.detail}</small></span><ArrowRight size={16}/></button>)}<div className="gravity-report-conclusion"><Sparkles size={20}/><span>概览 → 判断 → 下周行动</span></div></div><div className="gravity-report-source"><p>结合已保存的作品指标、账号表现与任务进展。历史周报不会随最新采集自动改变。</p><Button variant="outline" onClick={() => onNavigate("data")}>查看数据中心 <BarChart3 size={17}/></Button><p>累计数据与周期数据分别看待。“待验证”代表观察方向，尚不代表已证实有效。</p></div></section>
          </aside>
        </div>
      </>}
    </div>
  );
}

/** 校验 AI 给的 route 是否在本渲染层能跳的 Page 白名单里。
 *  normalizer 那边已校验过,这里是 belt-and-suspenders:防御老数据 / API 模式
 *  透传坏值。 */
function isReviewRoute(route: string): route is Page {
  const allowed: readonly string[] = [
    "assets", "calendar", "strategy", "workshop", "queue", "data", "settings", "accounts",
  ];
  return (allowed as readonly string[]).includes(route);
}

/** 页面 id → 中文名。**从 nav-data 派生**,不再手抄一份 Record<Page, string> ——
 *  手抄的那份每加一个 Page 就会被类型检查拦一次(2026-09-18 加「订阅与账单」时就撞上了),
 *  改这里一处即可,导航与 tooltip 永远一致。 */
// HIDDEN_NAV 也要带上:它是「有 Page 项但导航里没有」的下架页,少了它这份
// Record<Page, string> 就缺键(2026-09-21 评论与互动下架时撞到过)。
const PAGE_LABELS: Record<Page, string> = Object.fromEntries(
  [...PRIMARY_NAV, ...WORKSHOP_CHILDREN, ...OPS_GROUPS.flatMap((g) => g.children), ...HIDDEN_NAV].map((i) => [
    i.id,
    i.label,
  ]),
) as Record<Page, string>;

function pageLabel(route: Page): string {
  return PAGE_LABELS[route] ?? route;
}

function ReportProse({text, fallbackTitle = '本周综合判断'}: {text:string;fallbackTitle?:string}) {
  const matches = [...text.matchAll(/【([^】\n]+)】/g)];
  const blocks = matches.length ? [
    ...(text.slice(0,matches[0].index).trim() ? [{title:fallbackTitle,body:text.slice(0,matches[0].index).trim()}] : []),
    ...matches.map((match,index) => ({title:match[1],body:text.slice((match.index ?? 0)+match[0].length,matches[index+1]?.index ?? text.length).trim()})),
  ] : [{title:fallbackTitle,body:text}];
  return <div className="gravity-weekly-prose selectable">{blocks.map((block,index)=>{
    const marker = block.title === "本周判断" || block.title === "本周综合判断" ? "重点结论"
      : /问题|风险|瓶颈/.test(block.title) ? "需要关注"
      : /待验证|数据边界/.test(block.title) ? "谨慎判断" : null;
    return <div className="gravity-weekly-prose-block" key={index}><h3>{block.title}{marker && <span className="gravity-weekly-marker">{marker}</span>}</h3>{block.body.split(/\n\s*\n/).filter(Boolean).map((paragraph,i)=><p key={i}><ReportEmphasis text={paragraph}/></p>)}</div>;
  })}</div>;
}

/** Render only bounded emphasis spans as React text; model output is never HTML. */
function ReportEmphasis({text}: {text:string}) {
  const parts = text.split(/(\*\*[^*\n]{1,180}\*\*)/g);
  return <>{parts.map((part,index) => part.startsWith("**") && part.endsWith("**") && part.length > 4
    ? <strong className="gravity-weekly-keyphrase" key={index}>{part.slice(2,-2)}</strong>
    : part)}</>;
}
