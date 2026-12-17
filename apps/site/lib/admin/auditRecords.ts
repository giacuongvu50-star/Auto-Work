import { fetchPage, RECORD_PAGE_SIZE, type RecordFilter } from "./records";
export interface AuditRecord { id:string;created_at:Date;actor:string;action:string;target:string;outcome:string;request_id:string;before_data:unknown;after_data:unknown; }
export function getAuditPage(filter:RecordFilter, pageSize = RECORD_PAGE_SIZE) {
  const values:unknown[]=[],conditions:string[]=[];
  const value=(v:unknown)=>{values.push(v);return `$${values.length}`;};
  if(filter.query){const q=value(filter.query);conditions.push(`(position(lower(${q}) in lower(action))>0 OR position(lower(${q}) in lower(actor))>0 OR request_id=${q})`);}
  if(filter.from)conditions.push(`created_at>=${value(filter.from)}`);
  if(filter.until)conditions.push(`created_at<${value(filter.until)}`);
  return fetchPage<AuditRecord>("public.admin_audit_events","id,created_at,actor,action,target,outcome,request_id,before_data,after_data","created_at DESC,id DESC",conditions,values,filter.page,pageSize);
}
export const auditActionLabels:Record<string,string>={"admin.export":"导出后台数据","ai.service":"AI 服务配置","session.login":"登录","session.reauth":"重新验证","session.logout":"退出登录","session.revoke":"撤销登录","session.revoke_others":"退出其他设备","site.content":"官网内容修改","user.plan":"用户档位修改","plan.entitlement":"套餐权益修改","plan.active":"套餐上下架","alert.retry":"重试投递","alert.retry_batch":"批量重试失败告警","alert.clear_dedupe":"释放去重限制","release.publish":"下发版本","release.pause":"暂停版本","release.rollback":"回滚版本","release.policy":"更新策略修改","billing.close":"触发月底出账"};
