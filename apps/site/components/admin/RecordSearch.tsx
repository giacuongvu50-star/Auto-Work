import type { RecordFilter, RecordPage, SearchParams } from "@/lib/admin/records";
import { recordLink } from "@/lib/admin/records";

export default function RecordSearch({ prefix, title, filter, sp, statuses, dateNote }: { prefix:string; title:string; filter:RecordFilter; sp:SearchParams; statuses:{value:string; label:string}[]; dateNote:string }) {
  const retained = Object.entries(sp).filter(([key, value]) => value !== undefined && !key.startsWith(prefix) && !["ok","error","summary","_form"].includes(key));
  return <form action="/admin/billing" className="console-record-search">
    {retained.map(([key,value]) => <input type="hidden" key={key} name={key} value={value}/>)}
    <label>{title}查询<input name={`${prefix}q`} defaultValue={filter.query} maxLength={200} placeholder="记录 ID、用户 ID 或邮箱"/></label>
    <label>起始日期<input type="date" name={`${prefix}from`} defaultValue={filter.start}/></label>
    <label>结束日期<input type="date" name={`${prefix}to`} defaultValue={filter.end}/></label>
    <label>筛选<select name={`${prefix}status`} defaultValue={filter.status}>{statuses.map(s=><option key={s.value} value={s.value}>{s.label}</option>)}</select></label>
    <button className="gravity-primary-button" type="submit">查询</button>
    <a className="gravity-admin-mini-button" href={recordLink("/admin/billing",sp,{[`${prefix}q`]:undefined,[`${prefix}from`]:undefined,[`${prefix}to`]:undefined,[`${prefix}status`]:undefined,[`${prefix}page`]:undefined},`#${prefix}records`)}>重置</a>
    <p className="gravity-admin-note">{dateNote}；列表筛选不改变本月指标。</p>
    {filter.error && <p className="console-field-error" role="alert">{filter.error}</p>}
  </form>;
}

export function RecordPager({ result, path, sp, parameter, hash="" }: { result:Pick<RecordPage<unknown>,"total"|"page"|"pages">; path:string; sp:SearchParams; parameter:string; hash?:string }) {
  return <nav className="gravity-admin-pager" aria-label={`${parameter.startsWith("payment")?"支付":parameter.startsWith("invoice")?"账单":"告警"}记录分页`}>
    <span>匹配 {result.total} 条 · 第 {result.page} / {result.pages} 页</span>
    {result.page>1 && <a className="gravity-admin-mini-button" href={recordLink(path,sp,{[parameter]:result.page-1},hash)}>上一页</a>}
    {result.page<result.pages && <a className="gravity-admin-mini-button" href={recordLink(path,sp,{[parameter]:result.page+1},hash)}>下一页</a>}
  </nav>;
}
