import type { ReactNode, CSSProperties } from "react";
import Link from "next/link";
import {
  AlertOctagon,
  ArrowUpRight,
  Bell,
  Boxes,
  Clock,
  CreditCard,
  FileClock,
  Layers,
  Package,
  Receipt,
  Rocket,
  Send,
  ShieldOff,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";

const METRIC_ICONS = {
  users: Users,
  userPlus: UserPlus,
  clock: Clock,
  creditCard: CreditCard,
  wallet: Wallet,
  receipt: Receipt,
  trendingUp: TrendingUp,
  layers: Layers,
  package: Package,
  boxes: Boxes,
  rocket: Rocket,
  fileClock: FileClock,
  bell: Bell,
  alertOctagon: AlertOctagon,
  send: Send,
  shieldOff: ShieldOff,
} as const;

export type MetricIconKey = keyof typeof METRIC_ICONS;

export function ConsoleMetrics({items}:{items:{label:string;value:string|number;note:string;icon?:MetricIconKey}[]}) {
  const fallback=[Users,CreditCard,Layers,Bell];
  return <div className="console-metrics">{items.map((item,index)=>{const Icon=item.icon?METRIC_ICONS[item.icon]:fallback[index%fallback.length];return <section key={item.label}><div><Icon size={20}/>{item.label}</div><strong>{item.value}</strong><small>{item.note}</small></section>;})}</div>;
}
export { default as ConsoleTrend } from "./ConsoleTrend";
export function ConsoleDistribution({rows,title="订阅结构",footer}:{rows:{plan:string;count:number}[];title?:string;footer?:ReactNode}) {
 const total=rows.reduce((sum,row)=>sum+row.count,0);
 return <section className="gravity-admin-panel console-subscription-structure"><h3>{title}</h3><p className="gravity-admin-note">活跃与待续费订阅，按档位统计</p>{rows.map((row,index)=>{
  const percentage=total?Math.round(row.count/total*100):0;
  const series=["#3b65e9","#8060d4","#148a8c","#b27639"][index%4];
  return <div className="console-distribution-row" key={row.plan} style={{"--series":series} as CSSProperties}><div><strong><i aria-hidden="true"/>{row.plan}</strong><span>{row.count}<small> 位</small></span></div><div className="console-distribution-track"><i style={{width:`${percentage}%`}}/></div><small><b>{percentage}%</b> 有效订阅用户</small></div>;
 })}{!rows.length&&<p className="gravity-admin-empty">暂无订阅记录</p>}{footer}</section>;
}
export function ConsoleLinks(){return <div className="console-overview-links">{[{url:'plans',title:'套餐权益',note:'统一管理档位、额度与能力'},{url:'releases',title:'版本交付',note:'安装包、更新范围与下发记录'},{url:'users',title:'用户档案',note:'查看注册、订阅与使用记录'}].map(item=><Link className="gravity-admin-panel" key={item.url} href={`/admin/${item.url}`}><div><h3>{item.title}</h3><p>{item.note}</p></div><ArrowUpRight size={22}/></Link>)}</div>;}
