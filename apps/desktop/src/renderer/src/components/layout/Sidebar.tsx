import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ChevronRight, Sparkles, ShieldCheck, Send, PanelsTopLeft } from "lucide-react";
import type { Line, Plan, PlanTask, Profile } from "@gravity/core";
import { cn } from "@/lib/utils";
import { QUICK_NAV, SIDEBAR_GROUPS, type Page } from "./nav-data";
import "./workspace-status.css";
import LogoMark from "./LogoMark";
import ProfileSwitcher from "@/components/workbench/ProfileSwitcher";
export type { Page } from "./nav-data";
interface SidebarProps {
 page: Page; setPage: (id: Page) => void; line: Line | null; profile: Profile | null;
 onNavigateChat: () => void; searchSlot?: ReactNode;
 planBundle: { plan: Plan; tasks: PlanTask[] } | null;
 extraReviewCount?: number;
 runningCount: number; readyCount: number; tasksLength: number;
 onCommandClick: () => void; onToggleAssistant?: () => void;
 /** 进入全屏创作画布时自动临时收起侧栏，避免窄屏下挤压画布顶栏（不改写用户偏好） */
 forceCompact?: boolean;
}
// 工作台与数据中心保留在规划分组，审核中心提升为一级导航并保留在「内容与发布」分组中，便于第一时间看到待审角标。
/** 内容工坊由任务入口与流程承接，不重复占侧栏分组项。 */
const FLOW_NAV = ['workshop'] as const;
const KEY = 'sidebar:expanded-groups:v2';
function loadExpanded(): Set<string> {
 try { const value = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (Array.isArray(value)) return new Set(value.map((v: string) => v === 'publish' ? 'content' : v === 'data' ? 'planning' : v)); } catch {}
 return new Set(['planning', 'content']);
}
export default function Sidebar({page,setPage,line,profile,onNavigateChat,searchSlot,planBundle,extraReviewCount = 0,runningCount,readyCount,tasksLength,onCommandClick,onToggleAssistant,forceCompact = false}:SidebarProps) {
 const sidebarPage=page==='weekly'?'data':page==='diagnosis'?'strategy':page==='command'?'chat':page;
 const [expanded,setExpanded]=useState(loadExpanded);
 const [allTools,setAllTools]=useState(()=>{try{return localStorage.getItem('gravity:all-tools')==='true';}catch{return false;}});
 const [foldedState,setFolded]=useState(()=>{try{return localStorage.getItem('gravity:compact-nav-v2')!=='false'}catch{return true}});
 const folded=forceCompact || foldedState;
 function toggleTools(){if(folded){setFolded(false);setAllTools(true);try{localStorage.setItem('gravity:compact-nav-v2','false');localStorage.setItem('gravity:all-tools','true');}catch{}return;}setAllTools(value=>{try{localStorage.setItem('gravity:all-tools',String(!value));}catch{}return !value;});}
 useEffect(()=>{const group=SIDEBAR_GROUPS.find(g=>g.items.some(i=>i.id===sidebarPage));if(group)setExpanded(current=>new Set([...current,group.key]));},[sidebarPage]);
 useEffect(()=>{try{localStorage.setItem(KEY,JSON.stringify([...expanded]))}catch{}},[expanded]);
 function toggleFold(){setFolded(v=>{try{localStorage.setItem('gravity:compact-nav-v2',String(!v))}catch{}return !v})}
  const planReviewCount=planBundle?.tasks.filter(t=>t.status==='review').length ?? 0;
  const reviewCount=planReviewCount + extraReviewCount;
  const hasReviewCount=Boolean(planBundle) || extraReviewCount > 0;
  const renderNavLink=(item: { id: Page; label: string; icon: typeof ShieldCheck }, showActiveDot: boolean)=>{
    const badgeCount=item.id==='review' && reviewCount > 0 ? reviewCount : 0;
    const badgeLabel=badgeCount > 99 ? '99+' : String(badgeCount);
    return (
      <button
        key={item.id}
        title={badgeCount ? `${item.label}（${badgeCount} 条待审）` : item.label}
        aria-label={item.label}
        aria-current={sidebarPage===item.id?'page':undefined}
        onClick={()=>setPage(item.id)}
        className={cn('gravity-app-nav-link',sidebarPage===item.id&&'is-active')}
      >
        <item.icon size={18} strokeWidth={1.8}/>
        <span>{item.label}</span>
        {badgeCount > 0 ? <em className="gravity-nav-badge" data-testid="nav-review-badge">{badgeLabel}</em> : showActiveDot && sidebarPage===item.id && <i aria-hidden/>}
      </button>
    );
  };
  return <div className={cn('gravity-navigation-column',folded&&'is-folded',!folded&&allTools&&'is-all-tools')}>
   <aside className="gravity-app-sidebar">
    <div className="gravity-app-brand"><LogoMark size={40}/><div className="gravity-brand-copy"><strong>Gravity</strong><small>创作工作空间</small></div><button className="gravity-nav-fold" onClick={toggleFold} aria-label={folded?'展开导航栏':'收起导航栏'} aria-expanded={!folded}>{folded?<ArrowRight size={19}/>:<ArrowLeft size={19}/>}</button></div>
    <div className="gravity-app-profile"><ProfileSwitcher current={profile} onNavigateChat={onNavigateChat} compact={folded}/></div>
    <div className="gravity-app-search">{searchSlot}</div>
    <nav className="gravity-app-nav" aria-label="工作空间导航"><button className="gravity-all-tools" title="全部工具" aria-label={!folded&&allTools?'收起全部工具':'展开全部工具'} aria-expanded={!folded&&allTools} onClick={toggleTools}>{folded?<PanelsTopLeft size={20}/>:<ChevronRight size={16} className={allTools?'rotate-90':''}/>}<span>全部工具</span></button>{folded&&<div className="gravity-app-nav-items">{QUICK_NAV.map(item=>renderNavLink(item,false))}</div>}{!folded&&!allTools&&<div className="gravity-app-nav-items">{QUICK_NAV.map(item=>renderNavLink(item,true))}</div>}{!folded&&allTools&&SIDEBAR_GROUPS.map(group=>{
     const items=group.items.filter(item=>item.id!=='weekly'&&!FLOW_NAV.includes(item.id as typeof FLOW_NAV[number])&&(!item.lines||(line&&item.lines.includes(line))));if(!items.length)return null;
     const open=expanded.has(group.key),active=items.some(item=>item.id===sidebarPage);
     return <section className="gravity-app-nav-group" key={group.key}>
      {!folded&&<button className={cn('gravity-app-nav-toggle',active&&'is-current')} aria-expanded={open} aria-controls={`gravity-app-group-${group.key}`} onClick={()=>setExpanded(current=>{const next=new Set(current);if(next.has(group.key))next.delete(group.key);else next.add(group.key);return next})}><span className="gravity-app-nav-icon"><group.icon size={18}/></span><span className="whitespace-nowrap">{group.label}</span><small className="gravity-app-nav-count">{items.length}</small><ChevronRight size={14} className={open?'rotate-90':''}/></button>}
      {(open||folded)&&<div className="gravity-app-nav-items" id={`gravity-app-group-${group.key}`}>{items.map(item=>renderNavLink(item,true))}</div>}
     </section>
    })}</nav>
   {onToggleAssistant&&<button className="gravity-app-assistant" onClick={onToggleAssistant} title="问合伙人（⌘/Ctrl+J）"><Sparkles size={19}/><span>问合伙人</span><small>{typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '') ? '⌘ J' : 'Ctrl J'}</small></button>}
  </aside>
  <section className="gravity-workspace-status" aria-label="工作空间状态"><div className="gravity-status-title"><span className="gravity-status-symbol" aria-hidden="true"><LogoMark size={32}/></span><div><strong>工作空间状态</strong><small>{profile?.name?.trim()||'尚未建档'}</small></div></div><div className="gravity-status-tasks"><button data-status-tone="review" data-has-items={reviewCount > 0 ? "true" : undefined} aria-current={page === "review" ? "page" : undefined} title="查看待审核内容" aria-label={`等待审核：${hasReviewCount ? reviewCount : "尚未读取"}`} onClick={()=>setPage('review')}><ShieldCheck size={16}/><span>等待审核</span><strong>{hasReviewCount?reviewCount:'—'}</strong><ChevronRight size={13}/></button><button data-status-tone="publish" data-has-items={readyCount > 0 ? "true" : undefined} aria-current={page === "calendar" ? "page" : undefined} title="查看待发布内容" aria-label={`等待发布：${planBundle ? readyCount : "尚未读取"}`} onClick={()=>setPage('calendar')}><Send size={16}/><span>等待发布</span><strong>{planBundle?readyCount:'—'}</strong><ChevronRight size={13}/></button></div><button className="gravity-status-next" title="回到工作台查看下一步" onClick={onCommandClick}><span>{runningCount?`${runningCount} 个任务正在生成`:planBundle?`${tasksLength} 个任务 · ${reviewCount} 待审核`:'查看计划进展'}</span><ArrowRight size={15}/></button></section>
 </div>
}
