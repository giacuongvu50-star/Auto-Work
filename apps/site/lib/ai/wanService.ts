import {WAN_CREATE_PATH,WAN_QUERY_PATH} from '../../../../packages/core/src/providers/wan';
import {resolveAIService} from './serviceConfig';

export class WanEndpointChanged extends Error {}
export interface WanService {
 provider:'qwen'|'unirouter';
 key:string;
 baseUrl:string;
 modelsUrl:string;
 createPath:string;
 queryPath:string;
}
/** New tasks default to official Qwen. Saved tasks always use their recorded origin. */
export async function resolveWanService(savedBase?:string):Promise<WanService|null>{
 const selected=process.env.WAN_PROVIDER?.trim()||'qwen';
 const provider=savedBase?(savedBase==='https://api.uni-router.net'?'unirouter':'qwen'):selected;
 if(provider!=='qwen'&&provider!=='unirouter')throw Error('INVALID_WAN_PROVIDER');
 const config=await resolveAIService(provider);
 if(!config)return null;
 const baseUrl=provider==='qwen'?new URL(config.baseUrl).origin:config.baseUrl;
 if(savedBase&&savedBase!==baseUrl)throw new WanEndpointChanged();
 return {...config,provider,baseUrl,
  modelsUrl:provider==='qwen'?config.baseUrl+'/models':baseUrl+'/v1/models',
  createPath:provider==='qwen'?'/api/v1/services/aigc/video-generation/video-synthesis':WAN_CREATE_PATH,
  queryPath:provider==='qwen'?'/api/v1/tasks/':WAN_QUERY_PATH};
}
