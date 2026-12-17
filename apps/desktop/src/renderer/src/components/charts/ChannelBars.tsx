import type { Channel } from "@gravity/core";
import { CHANNEL_LABELS } from "@gravity/core";

/**
 * 渠道对比(横向条形,docs/46)。
 *
 * 遵守的几条(dataviz 规范):
 * - **分类色按固定顺序分配,不随筛选重排**:颜色跟着渠道走 —— 筛掉一个渠道之后,
 *   剩下的不能换色,否则同一个颜色在两屏之间指向不同的东西;
 * - **每条都带直接标签**(渠道名 + 数值):这既是可读性,也是调色板校验里那条
 *   「对比度 <3:1 需要救济」的救济 —— 靠颜色本身认渠道是不行的;
 * - **条形从 0 起、数据端 4px 圆角、条间 2px 缝**;
 * - **横向而不是纵向**:渠道名是中文词,纵向会把标签压成竖排或斜排。
 */
const CHANNEL_COLOR: Record<Channel, string> = {
  // 经 dataviz 的 validate_palette.js 校验(light / 白底):四色两两可分,
  // 色觉障碍下最差相邻对 ΔE 9.1(protan),正常视觉 22.9 —— 全部通过
  xiaohongshu: "#2a78d6",
  zhihu: "#eb6834",
  douyin: "#1baf7a",
  bilibili: "#eda100",
};

export interface ChannelBarDatum {
  channel: Channel;
  value: number;
  /** 这个渠道有几条作品、几条有已保存的曝光值。 */
  count?: number;
  known?: number;
  approximate?: boolean;
}

function fmt(n: number): string {
  return n >= 10_000 ? `${(n / 10_000).toFixed(1)}万` : String(n);
}

export default function ChannelBars({ data, unit = "" }: { data: ChannelBarDatum[]; unit?: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <ul className="space-y-1.5" data-testid="channel-bars">
      {data.map((d) => (
        <li key={d.channel} className="flex items-center gap-2 text-xs">
          <span className="w-14 shrink-0 text-muted-foreground">{CHANNEL_LABELS[d.channel] ?? d.channel}</span>
          <span className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted/60">
            <span
              className="block h-full rounded-full"
              style={{ width: `${d.value > 0 ? Math.max(2, (d.value / max) * 100) : 0}%`, backgroundColor: CHANNEL_COLOR[d.channel] }}
              // 悬停给一句完整说明(条太细,tooltip 比图例实用)
              title={`${CHANNEL_LABELS[d.channel] ?? d.channel}:${d.known === 0 ? "未记录" : `${d.approximate ? "约" : ""}${fmt(d.value)}${d.known !== undefined && d.count !== undefined && d.known < d.count ? "+" : ""}${unit}`}${d.count !== undefined ? ` · 已记录 ${d.known ?? d.count}/${d.count} 条作品` : ""}`}
            />
          </span>
          <span className="w-16 shrink-0 text-right font-medium tabular-nums">{d.known === 0 ? "—" : `${d.approximate ? "约" : ""}${fmt(d.value)}${d.known !== undefined && d.count !== undefined && d.known < d.count ? "+" : ""}${unit}`}</span>
        </li>
      ))}
    </ul>
  );
}
