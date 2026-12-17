import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PlanTask } from "@gravity/core";
import { CHANNEL_LABELS, FORMAT_LABELS, TASK_STATUS_LABELS } from "@gravity/core";
import { Check, ChevronDown, ListTodo, Search } from "lucide-react";
import ChannelIcon from "@/components/layout/ChannelIcon";
import "./task-select.css";

export function creativeTasks(tasks: PlanTask[], videoOnly = false) {
  return tasks.filter(task => !["published", "skipped"].includes(task.status) && (!videoOnly || task.format === "video_script"));
}
const optionName = (task: PlanTask) => `${TASK_STATUS_LABELS[task.status]} · ${task.topic} · ${CHANNEL_LABELS[task.channel]} · ${FORMAT_LABELS[task.format]} · ${task.date}`;
export default function WorkshopTaskSelect({ tasks, value, onChange, disabled, label = "选择任务", ariaLabel, hint }: {
  tasks: PlanTask[]; value: string; onChange: (id: string) => void; disabled?: boolean;
  label?: string; ariaLabel?: string; hint?: string;
}) {
  const id = useId(), trigger = useRef<HTMLButtonElement>(null), popup = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false), [query, setQuery] = useState(""), [active, setActive] = useState(0);
  const [position, setPosition] = useState({ left: 0, top: 0, width: 400, maxHeight: 360 });
  const task = tasks.find(item => item.id === value), locked = disabled || !tasks.length;
  const filtered = tasks.filter(item => optionName(item).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const current = Math.min(active, Math.max(0, filtered.length - 1));
  function close() { setOpen(false); trigger.current?.focus(); }
  function show() { if (!locked) { setQuery(""); setActive(Math.max(0, tasks.findIndex(item => item.id === value))); setOpen(true); } }
  function choose(next: PlanTask) { onChange(next.id); close(); }
  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const rect = trigger.current.getBoundingClientRect(), width = Math.min(Math.max(rect.width, 400), window.innerWidth - 24);
    const below = window.innerHeight - rect.bottom - 20, above = rect.top - 20, flip = below < 240 && above > below;
    const maxHeight = Math.min(400, Math.max(140, flip ? above : below));
    setPosition({ left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)), top: flip ? rect.top - maxHeight - 8 : rect.bottom + 8, width, maxHeight });
    search.current?.focus();
  }, [open]);
  useEffect(() => { if (locked) setOpen(false); }, [locked]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!trigger.current?.contains(event.target as Node) && !popup.current?.contains(event.target as Node)) setOpen(false); };
    const reposition = (event: Event) => { if (!popup.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside); window.addEventListener("resize", reposition); window.addEventListener("scroll", reposition, true);
    return () => { document.removeEventListener("pointerdown", outside); window.removeEventListener("resize", reposition); window.removeEventListener("scroll", reposition, true); };
  }, [open]);
  useEffect(() => { if (open) document.getElementById(`${id}-option-${current}`)?.scrollIntoView?.({ block: "nearest" }); }, [open, current, query]);
  if(tasks.length===1&&tasks[0].planId?.startsWith('creation:'))return null;
  return <div className="gravity-workshop-task-picker">
    <label htmlFor={id}>{label}<span>{tasks.length} 条任务</span></label>
    <button type="button" ref={trigger} id={id} role="combobox" aria-label={ariaLabel ?? label} aria-expanded={open} aria-controls={open ? `${id}-list` : undefined} aria-haspopup="listbox" aria-describedby={`${id}-hint`} value={value} disabled={locked} className="gravity-workshop-task-control"
      onClick={() => open ? close() : show()} onKeyDown={event => { if (["ArrowDown", "ArrowUp"].includes(event.key)) { event.preventDefault(); show(); } if (event.key === "Escape") close(); }}>
      <span className="gravity-workshop-task-icon" aria-hidden="true">{task ? <ChannelIcon channel={task.channel} size={30}/> : <ListTodo size={22}/>}</span>
      <span className="gravity-workshop-task-selected"><strong>{task?.topic ?? "暂无可用任务"}</strong><small>{task ? `${CHANNEL_LABELS[task.channel]} · ${FORMAT_LABELS[task.format]}` : "先在任务看板创建任务"}</small></span>
      <ChevronDown size={17} aria-hidden="true" className="gravity-workshop-task-chevron"/>
    </button>
    <p id={`${id}-hint`}>{task ? `${task.date ?? ""} · ${TASK_STATUS_LABELS[task.status]} · 已记住此任务` : hint ?? "选择任务后开始创作"}</p>{task && hint && <small>{hint}</small>}
    {open && createPortal(<div ref={popup} className="gravity-workshop-task-menu" style={position} onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); close(); }
      if (["ArrowDown", "ArrowUp"].includes(event.key)) { event.preventDefault(); setActive(Math.max(0, Math.min(filtered.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)))); }
      if (event.key === "Enter" && filtered[current]) { event.preventDefault(); choose(filtered[current]); }
      if (event.key === "Tab") setOpen(false);
    }}>
      <div className="gravity-workshop-task-search"><Search size={17} aria-hidden="true"/><input ref={search} value={query} aria-label="搜索任务" placeholder="搜索主题、平台或日期" aria-controls={`${id}-list`} role="combobox" aria-expanded="true" aria-autocomplete="list" aria-activedescendant={filtered[current] ? `${id}-option-${current}` : undefined} onChange={event => { setQuery(event.target.value); setActive(0); }}/></div>
      <div className="gravity-workshop-task-menu-heading"><span>{query ? "搜索结果" : "创作任务"}</span><small>{filtered.length} 条 · 按 ↑ ↓ 选择</small></div>
      <div id={`${id}-list`} role="listbox" aria-label={`${label}列表`} className="gravity-workshop-task-options">{filtered.map((item, index) => <div key={item.id} id={`${id}-option-${index}`} role="option" aria-selected={item.id === value} aria-label={optionName(item)} data-value={item.id} data-active={current === index} className="gravity-workshop-task-option" onPointerMove={() => setActive(index)} onMouseDown={event => event.preventDefault()} onClick={() => choose(item)}>
        <ChannelIcon channel={item.channel} size={28}/><section><div><strong>{item.topic}</strong><span data-status={item.status}>{TASK_STATUS_LABELS[item.status]}</span></div><p>{CHANNEL_LABELS[item.channel]} · {FORMAT_LABELS[item.format]}<time>{item.date}</time></p></section>{item.id === value && <Check aria-hidden="true" size={17}/>}</div>)}
        {!filtered.length && <div className="gravity-workshop-task-empty" role="status"><Search aria-hidden="true" size={24}/><strong>没有匹配的任务</strong><p>试试主题关键词或平台名称。</p></div>}
      </div>
    </div>, document.body)}
  </div>;
}
