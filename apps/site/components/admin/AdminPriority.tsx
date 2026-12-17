import { ShieldCheck, TriangleAlert, ArrowRight } from "lucide-react";
import { getChannelHealth, type OutboxStats } from "@/lib/admin/queries";

/** 由 Suspense 单独加载，渠道扫描不会阻塞指标和其余管理区。 */
export default async function AdminPriority({outbox,internalFailures}:{outbox:OutboxStats|null;internalFailures:number|null}) {
  const channels=await getChannelHealth().catch(()=>null);
  const categories=[
    {title:"近期已记录内部失败",count:internalFailures,href:"/admin/dashboard#service-health"},
    {title:"异常渠道账号",count:channels?.issues.length??null,href:"/admin/alerts#channel-issues"},
    {title:"停止重试的投递记录",count:outbox?.deliveryFailed??null,href:"/admin/alerts?status=failed_permanent&category=delivery"},
    {title:"待发送告警",count:outbox?.pending??null,href:"/admin/alerts"},
  ];
  const primary=categories.find(item=>(item.count??0)>0);
  const incomplete=categories.some(item=>item.count===null)||Boolean(channels?.failedSchemas.length);
  const isClear=!primary&&!incomplete;
  return <section className={`console-priority${isClear?" is-clear":""}`} aria-label="需要核对的异常类别">
    <span>{isClear?<ShieldCheck size={22} aria-hidden="true"/>:<TriangleAlert size={22} aria-hidden="true"/>}</span>
    <div><h2>{primary?`${primary.count} ${primary.title}`:incomplete?"部分异常数据暂不可用":"当前已接入范围未记录到上述异常"}</h2>
      <p>各类别分别核对，通知投递不代表故障修复。{incomplete&&"统计不完整，请刷新或检查服务。"}</p>
      <div className="console-priority-categories">{categories.map(item=><a key={item.title} href={item.href}>{item.title} <b>{item.count??"—"}</b></a>)}</div>
    </div>
    <a href={primary?.href??"/admin/alerts"}>打开对应记录 <ArrowRight size={16} aria-hidden="true"/></a>
  </section>;
}
