import { useRef, useState } from "react";
import type { MetricSeries } from "@gravity/core";

/**
 * 单序列趋势(docs/46)。**手写 SVG,不引图表库** —— 全仓只需要两种图,
 * 为它们装一个 500KB 的依赖不划算,而且那类库的默认样式与这套 UI 也不是一路。
 *
 * 遵守的几条(dataviz 规范):
 * - **单序列不要图例**:标题已经说了它是什么;
 * - **2px 线 + 8px 点**:细笔画,点要够大才点得中;
 * - **网格克制**:只有横向三条,颜色压到几乎看不见 —— 它是背景,不是内容;
 * - **直接标签只标首尾**:每个点都标数字会糊成一片;
 * - **hover 给十字准星 + 数值**:图是可交互的,不给就等于让人用眼睛估;
 * - **纵轴从 0 起**:截断纵轴会把一次微小波动画成断崖,那是最常见的骗人手法。
 */
const PAD = { top: 12, right: 16, bottom: 20, left: 40 };
const W = 520;
const H = 160;

function fmt(n: number): string {
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)}万`;
  return String(n);
}

/**
 * 横轴两端的标签。
 *
 * **跨度不到一天就显示时刻** —— 同一天采了几次时两端都写「9/28」,信息量为零
 * (真机截图上一眼看出来的:两端一模一样)。跨天才用日期。
 */
function fmtAxis(at: number, spanMs: number): string {
  const d = new Date(at);
  if (spanMs < 86_400_000) {
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export default function TrendChart({ series, label }: { series: MetricSeries; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const points = series.points;
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  // 纵轴从 0 到 max(留 15% 顶部余量);max 为 0 时给 1,避免除零把点堆在基线上
  const maxY = Math.max(1, series.max * 1.15);
  const firstAt = points[0].at;
  const spanX = Math.max(1, points[points.length - 1].at - firstAt);
  const x = (at: number) => points.length === 1 ? PAD.left + innerW / 2 : PAD.left + ((at - firstAt) / spanX) * innerW;
  const y = (v: number) => PAD.top + innerH - (v / maxY) * innerH;
  const path = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.at).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const px = ((e.clientX - rect.left) / rect.width) * W;
    let nearest = 0;
    for (let i = 1; i < points.length; i++) {
      if (Math.abs(x(points[i].at) - px) < Math.abs(x(points[nearest].at) - px)) nearest = i;
    }
    setHover(nearest);
  };

  const active = hover !== null ? points[hover] : null;

  return (
    <div className="relative">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={`${label}趋势,${points.length} 个采集点`}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {/* 网格与刻度:背景元素,压到最淡 */}
        {[0, 0.5, 1].map((ratio) => {
          const gy = PAD.top + innerH * (1 - ratio);
          return (
            <g key={ratio}>
              <line x1={PAD.left} x2={W - PAD.right} y1={gy} y2={gy} stroke="var(--border)" strokeWidth={1} />
              <text x={PAD.left - 6} y={gy + 3} textAnchor="end" className="fill-muted-foreground text-[9px]">
                {fmt(Math.round(maxY * ratio))}
              </text>
            </g>
          );
        })}

        <path d={path} fill="none" stroke="var(--primary)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />

        {points.map((p, i) => (
          <circle
            key={p.at}
            cx={x(p.at)}
            cy={y(p.value)}
            r={hover === i ? 5 : 4}
            fill="var(--primary)"
            // 2px 的底色描边:点叠在线上时才分得出来
            stroke="var(--card)"
            strokeWidth={2}
          />
        ))}

        {/* 直接标签只标首尾 —— 每个点都标会糊成一片 */}
        {[0, points.length - 1].filter((i, idx, arr) => arr.indexOf(i) === idx).map((i) => (
          <text
            key={`lbl${i}`}
            x={x(points[i].at)}
            y={y(points[i].value) - 10}
            textAnchor={points.length === 1 ? "middle" : i === 0 ? "start" : "end"}
            className="fill-foreground text-[10px] font-medium"
          >
            {fmt(points[i].value)}
          </text>
        ))}

        {/* 横轴只标首尾日期:中间的点靠 hover 看 */}
        {points.length === 1 ? <text x={PAD.left + innerW / 2} y={H - 6} textAnchor="middle" className="fill-muted-foreground text-[9px]">{new Date(firstAt).toLocaleString('zh-CN', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' })}</text> : <>
          <text x={PAD.left} y={H - 6} className="fill-muted-foreground text-[9px]">{fmtAxis(firstAt, spanX)}</text>
          <text x={W - PAD.right} y={H - 6} textAnchor="end" className="fill-muted-foreground text-[9px]">{fmtAxis(points[points.length - 1].at, spanX)}</text>
        </>}

        {active && (
          <line
            x1={x(active.at)}
            x2={x(active.at)}
            y1={PAD.top}
            y2={PAD.top + innerH}
            stroke="var(--primary)"
            strokeWidth={1}
            strokeDasharray="3 3"
          />
        )}
      </svg>

      {active && (
        <div
          className="pointer-events-none absolute -top-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] shadow-sm"
          style={{ left: `${(x(active.at) / W) * 100}%` }}
          role="status"
        >
          <span className="font-medium">{fmt(active.value)}</span>
          <span className="ml-1 text-muted-foreground">{new Date(active.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
        </div>
      )}
    </div>
  );
}
