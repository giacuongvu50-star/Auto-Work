"use client";
import { useState } from "react";
import { ConsoleTrend } from "./ConsoleSections";

export default function RevenueTrend({values}:{values:{label:string;value:number;simulated?:number}[]}) {
  const [days,setDays]=useState(7),[kind,setKind]=useState("live");
  const selected=values.slice(-days),simulated=selected.reduce((sum,item)=>sum+(item.simulated??0),0);
  const points=selected.map(p=>({label:p.label,value:kind==="mock"?(p.simulated??0):p.value-(p.simulated??0)}));
  return <ConsoleTrend title={kind==="mock"?"模拟成功支付趋势":"非模拟成功支付趋势"} note={`近 ${days} 天 · 按 UTC 日期统计，含今天。模拟成功支付合计 ¥${(simulated/100).toFixed(2)}。成功支付不表示银行实际到账。`} money values={points} controls={<div className="console-trend-controls">
    <label className="console-trend-range">支付类型<select value={kind} onChange={e=>setKind(e.target.value)} aria-label="收入趋势支付类型"><option value="live">非模拟</option><option value="mock">模拟</option></select></label>
    <label className="console-trend-range">统计周期<select value={days} onChange={e=>setDays(Number(e.target.value))} aria-label="收入趋势统计周期"><option value={7}>近 7 天</option><option value={15}>近 15 天</option><option value={30}>近 30 天</option></select></label>
  </div>}/>;
}
