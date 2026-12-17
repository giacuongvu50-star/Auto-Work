"use client";
import {useRef,useState} from 'react';
import {CircleCheck,PauseCircle,TriangleAlert,KeyRound} from 'lucide-react';
import {AI_SERVICES,type AIService,type AIServiceBatchResult,type AIServiceSummary,type AIServiceSaveResult,type AIServiceTestResult} from '@/lib/ai/serviceCatalog';
import AdminReauthDialog from './AdminReauthDialog';
import ProductionServiceIcon from './ProductionServiceIcon';
const providerKinds = { deepseek: 'text', qwen: 'vision', minimax: 'video', unirouter: 'video' } as const;
const MEDIA_SERVICE_IDS: readonly AIService[] = ['minimax', 'qwen', 'unirouter'];
type PendingSave={id:AIService;form:HTMLFormElement;data:FormData};
type PendingAction = { kind: 'save'; request: PendingSave } | { kind: 'breaker'; enabled: boolean };
export default function AIServiceSettings({services:initialServices,storageReady,action,testAction,circuitBreakerAction}:{services:AIServiceSummary[];storageReady:boolean;action:(form:FormData)=>Promise<AIServiceSaveResult>;testAction?:(form:FormData)=>Promise<AIServiceTestResult>;circuitBreakerAction?:(enabled:boolean)=>Promise<AIServiceBatchResult>}){
 const [services,setServices]=useState(initialServices),[saving,setSaving]=useState<AIService|null>(null),[testing,setTesting]=useState<AIService|null>(null),[breakerBusy,setBreakerBusy]=useState(false),[verification,setVerification]=useState<'reauth'|'signed_out'|null>(null);
 const [notice,setNotice]=useState<{id:AIService|'global';error:boolean;text:string}|null>(null);
 // Sensitive input stays in this mounted page only: no browser storage or URL drafts.
 const pending=useRef<PendingAction|null>(null),busy=useRef(false);
 const toggleBreaker=async(enabled:boolean)=>{
  if(!circuitBreakerAction||busy.current)return;
  busy.current=true;setBreakerBusy(true);setNotice(null);
  try{
   const result=await circuitBreakerAction(enabled);
   if(result.status==='reauth'||result.status==='signed_out'){pending.current={kind:'breaker',enabled};setVerification(result.status);return;}
   pending.current=null;
   if(result.status==='error'){setNotice({id:'global',error:true,text:result.message});return;}
   if(result.status==='updated'){
    setServices(result.services);
    setNotice({id:'global',error:false,text:result.enabled?'已恢复已配置的生图/视频媒体服务，新请求立即可用。':'已一键暂停全部平台托管生图/视频媒体服务（DeepSeek 文本策划不受影响）。'});
   }
  }catch{setNotice({id:'global',error:true,text:'熔断状态切换未确认，请刷新后核对当前服务开关。'});pending.current=null;}
  finally{busy.current=false;setBreakerBusy(false);}
 };
 const test=async(id:AIService,form:HTMLFormElement)=>{
  if(!testAction||busy.current)return;
  busy.current=true;setTesting(id);setNotice(null);
  try{
   const result=await testAction(new FormData(form));
   if(result.status==='signed_out'){setNotice({id,error:true,text:'管理员登录已过期，请刷新后重新登录再测试。'});return;}
   setNotice({id,error:result.status!=='ok',text:result.message});
  }catch{setNotice({id,error:true,text:'连接测试请求失败，请检查网络后重试。'});}
  finally{busy.current=false;setTesting(null);}
 };
 const save=async(request:PendingSave)=>{
  if(busy.current)return;busy.current=true;setSaving(request.id);setNotice(null);
  try{
   const result=await action(request.data);
   if(result.status==='reauth'||result.status==='signed_out'){pending.current={kind:'save',request};setVerification(result.status);return;}
   pending.current=null;
   if(result.status==='error'){setNotice({id:request.id,error:true,text:'配置未保存。'+result.message});return;}
   if(result.status==='saved'){
    setServices(current=>current.map(service=>service.id===request.id?result.service:service));
    const key=request.form.elements.namedItem('apiKey') as HTMLInputElement|null;if(key)key.value='';
    setNotice({id:request.id,error:false,text:'配置已保存，后续请求立即生效。'});
   }
  }catch{setNotice({id:request.id,error:true,text:'未能确认保存结果，当前输入已保留。请重试；若提示配置已更新，请先核对。'});pending.current=null;}
  finally{busy.current=false;setSaving(null);}
 };
  const configuredMedia=services.filter(s=>MEDIA_SERVICE_IDS.includes(s.id)&&s.source==='admin');
  const activeMediaCount=configuredMedia.filter(s=>s.enabled).length;
  return <div className="console-ai-services">
   <p className="gravity-admin-note">可以随时查看和填写。保存时如需验证，将在此页完成，输入不会丢失。</p>
   {circuitBreakerAction&&configuredMedia.length>0&&<section className="gravity-admin-panel" aria-label="高成本媒体服务应急熔断">
    <div className="console-ai-heading">
     <div><h2>高成本媒体服务应急熔断</h2><p>当上游余额告急或异常波动时，可一键暂停所有后台托管的生图/视频通道（MiniMax / Qwen / UniRouter），同时保留 DeepSeek 文本策划正常运转。</p></div>
     <div className="console-ai-actions">
      {activeMediaCount>0?<button type="button" className="gravity-secondary-button" disabled={breakerBusy||saving!==null||testing!==null} onClick={()=>void toggleBreaker(false)}>{breakerBusy?'正在暂停…':`一键暂停全部媒体服务（当前 ${activeMediaCount} 项启用）`}</button>:<button type="button" className="gravity-primary-button" disabled={breakerBusy||saving!==null||testing!==null} onClick={()=>void toggleBreaker(true)}>{breakerBusy?'正在恢复…':'恢复全部已配置媒体服务'}</button>}
     </div>
    </div>
    {notice?.id==='global'&&<p role={notice.error?'alert':'status'} className={notice.error?'console-field-error':'console-ai-saved'}>{notice.text}</p>}
   </section>}
  {!storageReady&&<div className="gravity-admin-tip is-error" role="alert"><TriangleAlert size={20} aria-hidden="true"/><div>服务器尚未启用密钥加密存储，暂时不能保存。<details><summary>查看一次性部署设置</summary><p>部署人员需设置 GRAVITY_AI_CONFIG_KEY（32 字节随机密钥的 64 位十六进制编码），并重启服务。配置后妥善备份，不随管理员密码更换。</p></details></div></div>}
  {services.map(service=>{const spec=AI_SERVICES[service.id],active=service.enabled&&service.configured&&!service.unreadable;const Icon=service.unreadable?TriangleAlert:active?CircleCheck:service.configured?PauseCircle:KeyRound;
   const status=service.unreadable?'密钥暂时无法读取':active?'已启用':service.configured?'已停用':'未配置';
   return <section className="gravity-admin-panel console-ai-service" key={service.id} id={service.id} aria-labelledby={service.id+'-title'}>
    <div className="console-ai-heading"><div className="production-provider-heading"><ProductionServiceIcon kind={providerKinds[service.id]}/><div><h2 id={service.id+'-title'}>{spec.name}<span>{spec.purpose}</span></h2><p>{spec.models}</p></div></div><span className={'console-ai-state'+(service.unreadable?' is-error':'')}><Icon size={18} aria-hidden="true"/>{status}</span></div>
    {service.unreadable&&<p className="console-field-error" role="alert">请恢复服务器加密密钥，或填写新的 API Key 后保存。旧记录仍保留。</p>}
    <form autoComplete="off" aria-label={spec.name+' 服务配置'} aria-busy={saving===service.id} onSubmit={event=>{
     event.preventDefault();if(busy.current||pending.current)return;
     const form=event.currentTarget;void save({id:service.id,form,data:new FormData(form)});
    }}>
     <input type="hidden" name="service" value={service.id}/><input type="hidden" name="revision" value={service.revision}/>
     <fieldset className="console-ai-fieldset" disabled={!storageReady||saving!==null||testing!==null}>
     <div className="console-ai-fields">
      <label htmlFor={service.id+'-key'}><span>API Key</span><input id={service.id+'-key'} name="apiKey" type="password" autoComplete="new-password" maxLength={4096} placeholder={service.configured?'已保存；留空保留，填写则替换':'粘贴此服务的 API Key'} aria-describedby={service.id+'-key-hint'} disabled={!storageReady}/><small id={service.id+'-key-hint'}>{service.id==='minimax'?'须填写按量 API Key（sk-api- 开头）；Coding Plan 密钥（sk-cp-）不支持按量生图与视频。只在服务端加密保存，不向用户下发。':'只在服务端加密保存，不向用户下发。'}</small></label>
      <label htmlFor={service.id+'-url'}><span>接口地址</span><input id={service.id+'-url'} name="baseUrl" type="url" required maxLength={512} defaultValue={service.baseUrl} placeholder={service.id==='qwen'?'从百炼复制业务空间 Base URL':spec.defaultBase} spellCheck={false} aria-describedby={service.id+'-url-hint'} disabled={!storageReady}/><small id={service.id+'-url-hint'}>{service.id==='qwen'?'与密钥使用同一地域，以 /compatible-mode/v1 结尾。':'仅支持官方地址，须与密钥所属地域一致。'}</small></label>
     </div>
     <div className="console-ai-actions"><label className="console-ai-toggle"><input type="checkbox" name="enabled" defaultChecked={service.enabled} disabled={!storageReady}/>启用此服务</label>{testAction&&<button type="button" className="gravity-secondary-button" disabled={!storageReady||saving!==null||testing!==null} onClick={event=>{const form=event.currentTarget.form;if(form)void test(service.id,form);}} title="只读探测接口连通性与密钥有效性，不产生模型费用">{testing===service.id?'连接测试中…':'测试连接'}</button>}<button type="submit" className="gravity-primary-button" disabled={!storageReady||saving!==null||testing!==null}>{saving===service.id?'正在保存…':'保存配置'}</button></div>
     </fieldset>
    </form>
    {notice?.id===service.id&&<p role={notice.error?'alert':'status'} className={notice.error?'console-field-error':'console-ai-saved'}>{notice.text}</p>}
    <p className="console-ai-source">{service.source==='environment'?'当前使用服务器环境配置；保存后由后台管理。':service.source==='admin'?'当前使用后台配置。':'保存并启用后，用户即可使用。'}{active?' 启用状态不代表已验证供应商权限或余额。':''}</p>
   </section>;
  })}
  {verification&&<AdminReauthDialog signedOut={verification==='signed_out'} onCancel={()=>{const act=pending.current;pending.current=null;setVerification(null);if(act?.kind==='save')setNotice({id:act.request.id,error:false,text:'尚未保存，填写的内容已保留。'});else if(act?.kind==='breaker')setNotice({id:'global',error:false,text:'未执行熔断切换。'});}} onVerified={()=>{const act=pending.current;pending.current=null;setVerification(null);if(act?.kind==='save')void save(act.request);else if(act?.kind==='breaker')void toggleBreaker(act.enabled);}}/>}
 </div>;
}
