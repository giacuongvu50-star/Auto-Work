import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/** 一条 slash 命令的定义(id 用于执行回调,label 是用户输入的完整命令名)。
 * keywords 用于模糊匹配 —— 用户打 /cl 时也能匹配 /clear。 */
export interface SlashCommand {
  id: string;
  /** 完整命令名(含前导 /),如 "/clear" */
  label: string;
  /** 命令说明,菜单中显示 */
  description: string;
  /** 模糊匹配关键词(可含中文) */
  keywords: string[];
}

/** 内置命令清单。id 是父组件执行的 key,label 是用户输入的形式。 */
export const SLASH_COMMANDS: SlashCommand[] = [
  {
    id: "clear",
    label: "/clear",
    description: "新建会话(等同头部 + 按钮)",
    keywords: ["clear", "新会话", "新建", "重置"],
  },
  {
    id: "regenerate",
    label: "/regenerate",
    description: "重新生成上一条助手回复",
    keywords: ["regenerate", "重新", "重生"],
  },
];

/** 与父组件共用的过滤实现 —— 只此一份,避免菜单与键盘导航按不同结果走(review #3) */
export function filterSlashCommands(query: string): SlashCommand[] {
  if (!query) return SLASH_COMMANDS;
  const q = query.toLowerCase();
  return SLASH_COMMANDS.filter(
    (c) => c.label.toLowerCase().includes(q) || c.keywords.some((k) => k.toLowerCase().includes(q)),
  );
}

interface SlashMenuProps {
  /** 已过滤的命令(由父组件用 filterSlashCommands 算好后传入,菜单不再自己过滤) */
  commands: SlashCommand[];
  /** 当前键盘高亮的命令索引(由父组件管理) */
  activeIndex: number;
  /** 选中某条命令后调用(id 用于父组件 dispatch) */
  onSelect: (id: string) => void;
  /** 鼠标 hover 同步 activeIndex(避免键盘和鼠标状态脱节) */
  onHover: (index: number) => void;
  /** 生成中禁用 —— 与头部「+」按钮的 disabled={busy} 保持一致(review #5) */
  disabled?: boolean;
  /** 关联的 textarea id,供 aria-controls / aria-activedescendant 使用(review #2) */
  listboxId: string;
}

/** slash 命令面板 —— 在输入框正上方弹出,左对齐 input。
 * 父组件负责决定何时挂载(query.startsWith("/") && !query.includes(" "))。 */
export default function SlashMenu({
  commands: filtered,
  activeIndex,
  onSelect,
  onHover,
  disabled = false,
  listboxId,
}: SlashMenuProps) {
  const listRef = useRef<HTMLDivElement>(null);

  // 键盘选中滚动到可视区
  useEffect(() => {
    const el = listRef.current?.children[activeIndex] as HTMLElement | undefined;
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (filtered.length === 0) {
    return (
      <div className="absolute bottom-full left-0 z-10 mb-1 w-72 rounded-lg border border-border bg-popover p-3 text-xs text-muted-foreground shadow-lg">
        没有匹配的命令
      </div>
    );
  }
  return (
    <div
      ref={listRef}
      id={listboxId}
      role="listbox"
      aria-label="slash 命令"
      className="absolute bottom-full left-0 z-10 mb-1 max-h-72 w-72 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
    >
      <div className="px-2 pb-1 pt-0.5 text-[10px] uppercase tracking-wider text-muted-foreground opacity-60">
        命令 · 继续输入可过滤,↑↓ 选择,Enter 执行,Esc 关闭
      </div>
      {filtered.map((c, i) => (
        <button
          key={c.id}
          id={`${listboxId}-opt-${c.id}`}
          type="button"
          role="option"
          aria-selected={i === activeIndex}
          disabled={disabled}
          onClick={() => onSelect(c.id)}
          onMouseEnter={() => onHover(i)}
          className={cn(
            "flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
            i === activeIndex ? "bg-primary-soft text-[#4c1d95]" : "text-foreground hover:bg-muted/60",
            disabled && "cursor-not-allowed opacity-50",
          )}
        >
          <div className="flex-1">
            <div className="font-mono font-medium">{c.label}</div>
            <div className="mt-0.5 text-[10px] text-muted-foreground">{c.description}</div>
          </div>
          <div className="mt-1 text-[10px] text-muted-foreground opacity-50">{c.label}</div>
        </button>
      ))}
    </div>
  );
}
