import type { Dispatch, RefObject, SetStateAction } from "react";
import { CalendarDays, Search, Sparkles, Workflow } from "lucide-react";
import { cn } from "@/lib/utils";
import type { NavItem, Page } from "./nav-data";

export interface PaletteCanvasItem {
  id: string;
  name: string;
  nodeCount: number;
}

export interface PaletteTaskItem {
  id: string;
  topic: string;
  channelLabel: string;
  date: string;
}

/** 与 AppShell 内 Result 类型同形(命令面板的扁平结果)。 */
export type FlatResult =
  | { kind: "page"; id: Page; item: NavItem }
  | { kind: "canvas"; id: string; item: PaletteCanvasItem }
  | { kind: "task"; id: string; item: PaletteTaskItem }
  | { kind: "action"; id: string; item: { label: string; hint: string; preset: string } };

interface CommandPaletteProps {
  /** 搜索框 input 引用,用于 ⌘K 聚焦 / 失焦 */
  searchRef: RefObject<HTMLInputElement | null>;
  query: string;
  setQuery: (q: string) => void;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  /** 当前轨道过滤后的可见导航项 */
  matchedPages: NavItem[];
  /** 匹配到的创作画布 */
  matchedCanvases?: PaletteCanvasItem[];
  /** 匹配到的计划任务 */
  matchedTasks?: PaletteTaskItem[];
  /** 当前查询匹配到的快捷行动 */
  matchedActions: { label: string; hint: string; preset: string }[];
  /** 扁平结果(可辨识联合) + 当前激活项下标(键盘上下移动) */
  flatResults: FlatResult[];
  activeIndex: number;
  setActiveIndex: Dispatch<SetStateAction<number>>;
  goPage: (id: Page) => void;
  openCanvas?: (canvasId: string) => void;
  openTask?: (taskId: string) => void;
  runQuickAction: (preset: string) => void;
  /** 侧栏折叠或画布全屏时通过 ⌘K / Ctrl+K 唤出的居中浮层模式 */
  floating?: boolean;
  onDismiss?: () => void;
}

/**
 * 搜索/命令面板(设计交付文档 §6.2):
 * - 顶部输入框(⌘K / Ctrl+K 聚焦)
 * - 下拉结果区:页面 + 快捷行动(真实 chat preset)
 * - 完全空查询时只渲染输入框 + ⌘K 提示,不弹下拉(下拉由 searchOpen 控制)
 *
 * 行为完全保留:键盘上下 / Home / End / Enter / Escape 的语义与原版一致。
 */
export default function CommandPalette({
  searchRef,
  query,
  setQuery,
  searchOpen,
  setSearchOpen,
  matchedPages,
  matchedCanvases = [],
  matchedTasks = [],
  matchedActions,
  flatResults,
  activeIndex,
  setActiveIndex,
  goPage,
  openCanvas,
  openTask,
  runQuickAction,
  floating = false,
  onDismiss,
}: CommandPaletteProps) {
  const showResults = floating ? true : searchOpen;
  const isMac =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");
  const mod = isMac ? "⌘" : "Ctrl+";
  const content = (
    <div className={floating ? "relative w-full max-w-lg" : "relative mx-4 mb-4"}>
      <div className="flex h-[42px] items-center gap-2 rounded-xl border border-border bg-card px-3 shadow-[var(--shadow-card)] focus-within:border-primary focus-within:ring-2 focus-within:ring-[var(--ring)]">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={searchRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSearchOpen(true);
          }}
          onFocus={() => setSearchOpen(true)}
          onBlur={() => {
            if (!floating) setSearchOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setQuery("");
              setSearchOpen(false);
              setActiveIndex(0);
              searchRef.current?.blur();
              onDismiss?.();
              return;
            }
            if (flatResults.length === 0) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIndex((i) => (i + 1) % flatResults.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIndex((i) => (i - 1 + flatResults.length) % flatResults.length);
              return;
            }
            if (e.key === "Home") {
              e.preventDefault();
              setActiveIndex(0);
              return;
            }
            if (e.key === "End") {
              e.preventDefault();
              setActiveIndex(flatResults.length - 1);
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              const target = flatResults[activeIndex];
              if (!target) return;
              if (target.kind === "page") goPage(target.id);
              else if (target.kind === "canvas") openCanvas?.(target.id);
              else if (target.kind === "task") openTask?.(target.id);
              else runQuickAction(target.item.preset);
            }
          }}
          placeholder="搜索页面、画布或任务…"
          className="min-w-0 flex-1 bg-transparent pr-1 text-[13px] outline-none placeholder:text-muted-foreground"
          aria-label="搜索页面、画布、任务或快捷行动"
          role="combobox"
          aria-expanded={showResults}
          aria-controls="search-listbox"
          aria-autocomplete="list"
          aria-activedescendant={
            showResults && flatResults[activeIndex]
              ? `search-opt-${flatResults[activeIndex].kind}-${flatResults[activeIndex].id}`
              : undefined
          }
        />
        <kbd className="shrink-0 rounded-md border border-border bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
          {floating
            ? "ESC"
            : typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "")
              ? "⌘K"
              : "Ctrl K"}
        </kbd>
      </div>

      {showResults && (
        <div
          id="search-listbox"
          role="listbox"
          onMouseDown={(e) => e.preventDefault() /* 保持输入框焦点,让按钮点击可触发 */}
          className="absolute inset-x-0 top-[46px] z-20 max-h-[60vh] overflow-y-auto rounded-xl border border-border bg-card p-1.5 shadow-[var(--shadow-card)]"
        >
          {flatResults.length === 0 && (
            <div className="px-3 py-4 text-center text-xs text-muted-foreground">
              没有匹配的页面或行动
            </div>
          )}
          {matchedPages.length > 0 && (
            <div className="px-2.5 pb-1 pt-1.5 text-[10px] font-semibold tracking-wide text-[#9a8aa9]">
              页面
            </div>
          )}
          {matchedPages.map((i) => {
            const idx = flatResults.findIndex((r) => r.kind === "page" && r.id === i.id);
            const isActive = idx === activeIndex;
            return (
              <button
                key={i.id}
                id={`search-opt-page-${i.id}`}
                role="option"
                aria-selected={isActive}
                onClick={() => goPage(i.id)}
                onMouseEnter={() => setActiveIndex(idx)}
                className={cn(
                  "flex h-9 w-full items-center gap-2 truncate rounded-lg px-2.5 text-left text-[13px]",
                  isActive
                    ? "bg-primary-soft font-medium text-[#4c1d95] dark:text-indigo-200"
                    : "text-foreground hover:bg-muted/60",
                )}
              >
                <i.icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                <span className="truncate">{i.label}</span>
              </button>
            );
          })}
          {matchedCanvases.length > 0 && (
            <div className="px-2.5 pb-1 pt-2 text-[10px] font-semibold tracking-wide text-[#9a8aa9]">
              创作画布
            </div>
          )}
          {matchedCanvases.map((c) => {
            const idx = flatResults.findIndex((r) => r.kind === "canvas" && r.id === c.id);
            const isActive = idx === activeIndex;
            return (
              <button
                key={c.id}
                id={`search-opt-canvas-${c.id}`}
                role="option"
                aria-selected={isActive}
                onClick={() => openCanvas?.(c.id)}
                onMouseEnter={() => setActiveIndex(idx)}
                className={cn(
                  "flex h-9 w-full items-center gap-2 truncate rounded-lg px-2.5 text-left text-[13px]",
                  isActive
                    ? "bg-primary-soft font-medium text-[#4c1d95] dark:text-indigo-200"
                    : "text-foreground hover:bg-muted/60",
                )}
              >
                <Workflow className="size-4 shrink-0 text-emerald-600" strokeWidth={1.8} />
                <span className="truncate">{c.name}</span>
                <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                  {c.nodeCount} 节点
                </span>
              </button>
            );
          })}
          {matchedTasks.length > 0 && (
            <div className="px-2.5 pb-1 pt-2 text-[10px] font-semibold tracking-wide text-[#9a8aa9]">
              计划任务
            </div>
          )}
          {matchedTasks.map((t) => {
            const idx = flatResults.findIndex((r) => r.kind === "task" && r.id === t.id);
            const isActive = idx === activeIndex;
            return (
              <button
                key={t.id}
                id={`search-opt-task-${t.id}`}
                role="option"
                aria-selected={isActive}
                onClick={() => openTask?.(t.id)}
                onMouseEnter={() => setActiveIndex(idx)}
                className={cn(
                  "flex h-9 w-full items-center gap-2 truncate rounded-lg px-2.5 text-left text-[13px]",
                  isActive
                    ? "bg-primary-soft font-medium text-[#4c1d95] dark:text-indigo-200"
                    : "text-foreground hover:bg-muted/60",
                )}
              >
                <CalendarDays className="size-4 shrink-0 text-amber-600" strokeWidth={1.8} />
                <span className="truncate">{t.topic}</span>
                <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                  {t.channelLabel}
                  {t.date ? ` · ${t.date}` : ""}
                </span>
              </button>
            );
          })}
          {matchedActions.length > 0 && (
            <div className="px-2.5 pb-1 pt-2 text-[10px] font-semibold tracking-wide text-[#9a8aa9]">
              快捷行动
            </div>
          )}
          {matchedActions.map((a) => {
            const idx = flatResults.findIndex((r) => r.kind === "action" && r.id === a.label);
            const isActive = idx === activeIndex;
            return (
              <button
                key={a.label}
                id={`search-opt-action-${a.label}`}
                role="option"
                aria-selected={isActive}
                onClick={() => runQuickAction(a.preset)}
                onMouseEnter={() => setActiveIndex(idx)}
                className={cn(
                  "flex h-9 w-full items-center gap-2 truncate rounded-lg px-2.5 text-left text-[13px]",
                  isActive
                    ? "bg-primary-soft font-medium text-[#4c1d95] dark:text-indigo-200"
                    : "text-foreground hover:bg-muted/60",
                )}
              >
                <Sparkles className="size-4 shrink-0 text-primary" strokeWidth={1.8} />
                <span className="truncate">{a.label}</span>
                <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">{a.hint}</span>
              </button>
            );
          })}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/70 px-2.5 pt-2 pb-1 text-[10px] text-muted-foreground">
            <span><kbd className="rounded border border-border bg-muted px-1 py-0.5">{mod}K</kbd> 全局搜索</span>
            <span><kbd className="rounded border border-border bg-muted px-1 py-0.5">{mod}J</kbd> 合伙人抽屉</span>
            <span><kbd className="rounded border border-border bg-muted px-1 py-0.5">{mod}F</kbd> 画布搜节点</span>
            <span><kbd className="rounded border border-border bg-muted px-1 py-0.5">ESC</kbd> 关闭</span>
          </div>
        </div>
      )}
    </div>
  );

  if (!floating) return content;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="快速跳转命令面板"
      className="fixed inset-0 z-[130] flex items-start justify-center bg-black/45 px-4 pt-[14vh] backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onDismiss?.();
      }}
    >
      {content}
    </div>
  );
}