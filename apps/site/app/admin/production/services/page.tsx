import ProductionLayout from '@/components/admin/ProductionLayout';
import {AdminTip} from '@/components/admin/AdminShell';
import AIServiceSettings from '@/components/admin/AIServiceSettings';
import {requireAdminSession} from '@/lib/admin/session';
import {saveAIServiceAction,testAIServiceAction,toggleMediaCircuitBreakerAction} from '@/lib/admin/aiActions';
import {aiConfigStorageReady,listAIServiceSummaries} from '@/lib/ai/serviceConfig';
export const dynamic='force-dynamic';
export const metadata={title:'模型与服务 · Gravity 管理员',robots:{index:false,follow:false}};
const errors:Record<string,string>={input:'配置未保存。请检查官方接口地址与密钥格式。',storage:'配置未保存。请检查服务器的密钥加密设置，或重新填写 API Key。',missing_key:'配置未保存。首次配置需要填写 API Key。',conflict:'配置已被其他管理员修改。请刷新页面、核对当前设置后再保存。',save:'暂时无法保存，请稍后重试。'};
export default async function AIPage({searchParams}:{searchParams:Promise<{ok?:string;error?:string}>}){
 await requireAdminSession('/admin/production/services');const sp=await searchParams;
 let services;try{services=await listAIServiceSummaries();}catch{/* Render honest unavailable state without environment fallback. */}
 return <ProductionLayout active="services">
  <div className="production-heading"><div><h2>模型与服务</h2><p>统一配置平台模型。保存后，新请求立即使用最新配置。</p></div></div>
  {sp.ok==='saved'&&<AdminTip>配置已保存。用户无需填写密钥；已有生成任务不会重新提交。</AdminTip>}
  {sp.error&&<AdminTip tone="error">{errors[sp.error]??errors.save}</AdminTip>}
  {!services?<AdminTip tone="error">暂时无法读取服务配置，请检查数据库迁移或稍后刷新。</AdminTip>:<AIServiceSettings services={services} storageReady={aiConfigStorageReady()} action={saveAIServiceAction} testAction={testAIServiceAction} circuitBreakerAction={toggleMediaCircuitBreakerAction}/>}
 </ProductionLayout>;
}
