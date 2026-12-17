"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { TrendingUp } from "lucide-react";

type Point = { label: string; value: number };

/** Uses the original daily values and cents; styling never interpolates or substitutes data. */
export default function ConsoleTrend({ title, note, values, money = false, controls }: {
  title: string; note: string; values: Point[]; money?: boolean; controls?: ReactNode;
}) {
  const id = useId().replaceAll(":", "");
  const refs=useRef<(SVGGElement|null)[]>([]);
  const [keyboardIndex,setKeyboardIndex]=useState(0);
  const [selection, setSelection] = useState<Point | null>(null);
  const selected = values.find(point => point.label === selection?.label && point.value === selection?.value);
  const tickUnit = money ? 100 : 1;
  const maximum = Math.max(3 * tickUnit, Math.ceil(Math.max(0, ...values.map(point => point.value)) / (3 * tickUnit)) * 3 * tickUnit);
  const format = (value: number) => money ? `¥${(value / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}` : value.toLocaleString("zh-CN");
  const coords = values.map((point, index) => ({ ...point, x: values.length === 1 ? 390 : 60 + index * 680 / (values.length - 1), y: 195 - point.value / maximum * 165 }));
  const line = coords.map(point => `${point.x},${point.y}`).join(" ");
  const area = coords.length ? `M${line.replaceAll(" ", " L")} L${coords.at(-1)!.x},195 L${coords[0].x},195Z` : "";
  const total = values.reduce((sum, point) => sum + point.value, 0);

  return <section className="gravity-admin-panel console-trend" data-chart-kind={money ? "revenue" : "users"}>
    <div className="console-trend-heading"><h3><TrendingUp size={20} aria-hidden="true" />{title}</h3>{controls}</div>
    <p className="gravity-admin-note">{note}</p>
    {values.length ? <>
      <div className="console-chart-tools"><span>{money ? "单位：元" : "单位：人"}</span><output className={`console-chart-readout${selected ? " has-value" : ""}`} aria-live="polite">{selected ? `${selected.label} · ${format(selected.value)}${money ? "" : " 人"}` : "聚焦图表后用左右方向键逐日查看，Home / End 到首尾"}</output></div>
      <svg className="console-line-chart" viewBox="0 0 780 235" role="group" aria-label={`${title}按日统计`}>
        <defs>
          <linearGradient id={`${id}-line`}><stop offset="0" stopColor="var(--plot-start)" /><stop offset="1" stopColor="var(--plot-end)" /></linearGradient>
          <linearGradient id={`${id}-area`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--plot-end)" stopOpacity=".22" /><stop offset="1" stopColor="var(--plot-start)" stopOpacity=".015" /></linearGradient>
        </defs>
        {[30, 85, 140, 195].map((y, index) => <g key={y}><line className={`console-plot-grid${index === 3 ? " is-baseline" : ""}`} x1="57" x2="753" y1={y} y2={y} /><text className="console-axis-value" x="48" y={y + 4} textAnchor="end">{format(maximum - index * maximum / 3)}</text></g>)}
        <path d={area} fill={`url(#${id}-area)`} />
        <polyline className="console-line-halo" points={line} stroke={`url(#${id}-line)`} fill="none" strokeWidth="9" strokeLinejoin="round" strokeLinecap="round" />
        <polyline points={line} stroke={`url(#${id}-line)`} fill="none" strokeWidth="3.2" strokeLinejoin="round" strokeLinecap="round" />
        {coords.map((point, index) => {
          const active = selected?.label === point.label;
          const showDate = values.length <= 7 || index % Math.ceil((values.length - 1) / 6) === 0 || index === values.length - 1;
          return <g key={point.label}>
            {active && <line className="console-plot-crosshair" x1={point.x} x2={point.x} y1="30" y2="195" />}
            <g className={`console-plot-point${active ? " is-selected" : ""}`} ref={node=>{refs.current[index]=node;}} tabIndex={index===Math.min(keyboardIndex,values.length-1)?0:-1} role="button" aria-label={`${point.label} · ${format(point.value)}${money ? "" : " 人"}`} aria-pressed={active} onMouseEnter={() => setSelection(point)} onFocus={() => {setKeyboardIndex(index);setSelection(point);}} onClick={() => {setKeyboardIndex(index);setSelection(point);}} onKeyDown={event => { if (["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) {event.preventDefault();const next=event.key==="Home"?0:event.key==="End"?values.length-1:Math.max(0,Math.min(values.length-1,index+(event.key==="ArrowRight"?1:-1)));setKeyboardIndex(next);refs.current[next]?.focus();} else if(event.key==="Escape"){setSelection(null);} else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelection(point); } }}>
              <circle className="console-point-hit" cx={point.x} cy={point.y} r="14" />
              <circle className="console-point-halo" cx={point.x} cy={point.y} r="9" />
              <circle className="console-point-dot" cx={point.x} cy={point.y} r={active ? 4.5 : 3.5} />
            </g>
            {showDate && <text className="console-axis-date" x={point.x} y="228" textAnchor="middle">{point.label}</text>}
          </g>;
        })}
      </svg>
      <div className="console-trend-footer"><span className="console-plot-legend">{money ? title.replace("趋势","") : "每日新注册"}</span><p>近 {values.length} 天合计 <b>{format(total)}{money ? "" : " 人"}</b></p></div>
      <details className="console-daily-data"><summary>查看每日数据</summary><div className="console-table-scroll" tabIndex={0} role="region" aria-label={`${title}每日数据`}><table className="gravity-admin-table"><thead><tr><th>UTC 日期</th><th>{money?"成功支付金额":"新注册人数"}</th></tr></thead><tbody>{values.map(p=><tr key={p.label}><td>{p.label}</td><td>{format(p.value)}{money?"":" 人"}</td></tr>)}</tbody></table></div></details>
    </> : <p className="gravity-admin-empty">暂无趋势数据。</p>}
  </section>;
}
