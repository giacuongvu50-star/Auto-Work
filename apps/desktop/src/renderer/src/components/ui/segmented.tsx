import { cn } from "@/lib/utils";

/**
 * 分段控件:一组互斥选项(筛选)。
 *
 * 外形与页面顶部的页签一致(圆角容器 + 内侧圆角块),但当前项用**页面主色**强调 ——
 * 页签回答「去哪」、分段控件回答「看哪一部分」,靠颜色与位置区分层次。
 *
 * 当前使用方:素材库「生成内容」的四分类筛选、数据中心的渠道筛选。
 * 两处共用一份样式,避免各写一套后慢慢漂开(2026-09-21 加数据中心时抽出来)。
 */
export interface SegmentedOption<T extends string> {
  key: T;
  label: string;
  icon?: import("react").ReactNode;
  /** 数量角标;省略或 0 时不显示 */
  count?: number;
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (key: T) => void;
  ariaLabel?: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-muted/40 p-0.5"
    >
      {options.map((o) => {
        const on = o.key === value;
        return (
          <button
            key={o.key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.key)}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7c3aed]/40",
              on ? "bg-background text-primary shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {o.icon}{o.label}
            {typeof o.count === "number" && o.count > 0 && (
              <span
                className={cn(
                  "min-w-[1.1rem] rounded-full px-1 py-px text-center text-[10px] leading-tight tabular-nums",
                  on ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
                )}
              >
                {o.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
