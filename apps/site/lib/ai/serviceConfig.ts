import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {getPool} from '@/lib/db/client';
import {AI_SERVICES,AI_SERVICE_IDS,isAIService,type AIService,type AIServiceSummary} from './serviceCatalog';
import {checkAnalysisBaseUrl} from './qwenVideo';
interface Row {id:AIService;enabled:boolean;base_url:string;key_encrypted:string;revision:number;updated_at:Date}
export class AIConfigError extends Error {constructor(readonly code:'input'|'base_url'|'key_format'|'storage'|'missing_key'|'conflict'){super(code);}}
function encryptionKey(){const raw=process.env.GRAVITY_AI_CONFIG_KEY;if(!raw||! /^[a-f0-9]{64}$/i.test(raw))throw new AIConfigError('storage');return Buffer.from(raw,'hex');}
export function aiConfigStorageReady(){try{encryptionKey();return true;}catch{return false;}}
export function sealAIKey(id:AIService,key:string){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey(),iv);cipher.setAAD(Buffer.from('gravity-ai:'+id));const data=Buffer.concat([cipher.update(key,'utf8'),cipher.final()]);return ['v1',iv.toString('base64'),cipher.getAuthTag().toString('base64'),data.toString('base64')].join('.');}
export function openAIKey(id:AIService,encrypted:string){try{const [version,iv,tag,data,...rest]=encrypted.split('.');if(version!=='v1'||rest.length||!iv||!tag||!data)throw Error();const decipher=createDecipheriv('aes-256-gcm',encryptionKey(),Buffer.from(iv,'base64'));decipher.setAAD(Buffer.from('gravity-ai:'+id));decipher.setAuthTag(Buffer.from(tag,'base64'));return Buffer.concat([decipher.update(Buffer.from(data,'base64')),decipher.final()]).toString('utf8');}catch{throw new AIConfigError('storage');}}
export function validateAIBase(id:AIService,raw:string){
 if(id==='qwen')return checkAnalysisBaseUrl(raw);
 const url=new URL(raw);const hosts=id==='unirouter'?['api.uni-router.net']:id==='deepseek'?['api.deepseek.com']:['api.minimaxi.com','api.minimax.io','api.minimax.cn'];
 if(url.protocol!=='https:'||!hosts.includes(url.hostname)||url.username||url.password||url.port||url.search||url.hash||!['','/'].includes(url.pathname))throw new AIConfigError('input');return url.origin;
}
function environment(id:AIService){const spec=AI_SERVICES[id],key=process.env[spec.keyEnv]?.trim(),base=process.env[spec.baseEnv]?.trim()||spec.defaultBase;if(!key||!base)return null;try{return {key,baseUrl:validateAIBase(id,base)};}catch{return null;}}
async function row(id:AIService){return (await getPool().query<Row>('SELECT id,enabled,base_url,key_encrypted,revision,updated_at FROM public.ai_service_configs WHERE id=$1',[id])).rows[0];}
/** No cache: a saved setting applies to the next request, across workers. A disabled or unreadable override never falls back. */
export async function resolveAIService(id:AIService):Promise<{key:string;baseUrl:string}|null>{
 const stored=await row(id);if(!stored)return environment(id);if(!stored.enabled)return null;
 return {key:openAIKey(id,stored.key_encrypted),baseUrl:validateAIBase(id,stored.base_url)};
}
export async function listAIServiceSummaries():Promise<AIServiceSummary[]>{
 const rows=(await getPool().query<Row>('SELECT id,enabled,base_url,key_encrypted,revision,updated_at FROM public.ai_service_configs')).rows;
 return AI_SERVICE_IDS.map(id=>{const r=rows.find(r=>r.id===id),env=r?null:environment(id);let unreadable=false;if(r)try{openAIKey(id,r.key_encrypted);}catch{unreadable=true;}
 return {id,enabled:r?.enabled??!!env,configured:!!(r?.key_encrypted||env),baseUrl:r?.base_url??env?.baseUrl??AI_SERVICES[id].defaultBase,source:r?'admin':env?'environment':'none',revision:r?.revision??0,updatedAt:r?.updated_at.toISOString()??null,unreadable};});
}
/** 解析管理员测试连接所需的密钥与合法官方地址（优先使用表单新填值，留空则回退到已保存或环境变量）。 */
export async function resolveAIServiceForTest(input:{id:unknown;key:string;baseUrl:string}):Promise<{id:AIService;key:string;baseUrl:string}>{
 if(!isAIService(input.id)||typeof input.key!=='string'||input.key.length>4096||typeof input.baseUrl!=='string'||input.baseUrl.length>512)throw new AIConfigError('input');
 const id=input.id;let baseUrl:string;try{baseUrl=validateAIBase(id,input.baseUrl.trim());}catch{throw new AIConfigError('base_url');}
 const previous=await row(id);
 const key=input.key.trim()||(previous?openAIKey(id,previous.key_encrypted):environment(id)?.key);
 if(!key)throw new AIConfigError('missing_key');
 if(/[\s\x00-\x1f\x7f]/.test(key))throw new AIConfigError('key_format');
 return {id,key,baseUrl};
}
export async function saveAIService(input:{id:unknown;key:string;baseUrl:string;enabled:boolean;revision:number}){
 if(!isAIService(input.id)||typeof input.key!=='string'||input.key.length>4096||typeof input.baseUrl!=='string'||input.baseUrl.length>512||typeof input.enabled!=='boolean'||!Number.isSafeInteger(input.revision)||input.revision<0)throw new AIConfigError('input');
 const id=input.id;let baseUrl:string;try{baseUrl=validateAIBase(id,input.baseUrl.trim());}catch{throw new AIConfigError('base_url');}
 const previous=await row(id);if((previous?.revision??0)!==input.revision)throw new AIConfigError('conflict');
 const key=input.key.trim()||(previous?openAIKey(id,previous.key_encrypted):environment(id)?.key);if(!key)throw new AIConfigError('missing_key');if(/[\s\x00-\x1f\x7f]/.test(key))throw new AIConfigError('key_format');
 const encrypted=sealAIKey(id,key);
 const result=previous?await getPool().query('UPDATE public.ai_service_configs SET enabled=$2,base_url=$3,key_encrypted=$4,revision=revision+1,updated_at=now() WHERE id=$1 AND revision=$5 RETURNING id',[id,input.enabled,baseUrl,encrypted,input.revision]):await getPool().query('INSERT INTO public.ai_service_configs(id,enabled,base_url,key_encrypted) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING RETURNING id',[id,input.enabled,baseUrl,encrypted]);
 if(!result.rowCount)throw new AIConfigError('conflict');return {ok:true as const,service:{id,enabled:input.enabled,configured:true,baseUrl,source:'admin' as const,revision:input.revision+1,updatedAt:new Date().toISOString(),unreadable:false}};
}
const MEDIA_CIRCUIT_BREAKER_IDS: readonly AIService[] = ['minimax', 'qwen', 'unirouter'];
/** 管理员应急熔断：批量暂停或恢复已配置的高成本媒体服务（生图/视频/语音），不影响 DeepSeek 文本策划。 */
export async function setMediaServicesEnabled(enabled: boolean): Promise<AIServiceSummary[]> {
 await getPool().query(
  'UPDATE public.ai_service_configs SET enabled=$1, revision=revision+1, updated_at=now() WHERE id = ANY($2::text[])',
  [enabled, MEDIA_CIRCUIT_BREAKER_IDS],
 );
 return listAIServiceSummaries();
}
