import {TEXT_MODEL_LABEL} from '../../../../packages/core/src/providers/textModel';
export type AIServiceSaveResult = {status:'saved';service:AIServiceSummary}|{status:'reauth'|'signed_out'}|{status:'error';message:string};
export type AIServiceBatchResult = {status:'updated';services:AIServiceSummary[];enabled:boolean}|{status:'reauth'|'signed_out'}|{status:'error';message:string};
export type AIServiceTestResult = {status:'ok';message:string}|{status:'error';message:string}|{status:'signed_out'};
export const AI_SERVICES = {
  unirouter: {name: 'UniRouter', purpose: 'Wan 视频生成（备用通道）', models: 'Wan 3.0', defaultBase: 'https://api.uni-router.net', keyEnv: 'UNIROUTER_API_KEY', baseEnv: 'UNIROUTER_BASE_URL'},
  deepseek: {name: 'DeepSeek', purpose: '文字与策划', models: TEXT_MODEL_LABEL, defaultBase: 'https://api.deepseek.com', keyEnv: 'DEEPSEEK_API_KEY', baseEnv: 'DEEPSEEK_API_BASE'},
  qwen: {name: 'Qwen', purpose: '音视频分析与 Wan 视频生成', models: 'Qwen3.8 Omni Flash / Wan 3.0', defaultBase: '', keyEnv: 'DASHSCOPE_API_KEY', baseEnv: 'DASHSCOPE_BASE_URL'},
  minimax: {name: 'MiniMax', purpose: '图片、视频、配音与图片理解', models: 'Image-01 / H3 / Hailuo 2.3 / Speech 2.6', defaultBase: 'https://api.minimaxi.com', keyEnv: 'MINIMAX_API_KEY', baseEnv: 'MINIMAX_API_BASE'},
} as const;
export type AIService = keyof typeof AI_SERVICES;
export const AI_SERVICE_IDS = Object.keys(AI_SERVICES) as AIService[];
export function isAIService(value: unknown): value is AIService { return typeof value === 'string' && Object.hasOwn(AI_SERVICES,value); }
export interface AIServiceSummary {id:AIService;enabled:boolean;configured:boolean;baseUrl:string;source:'admin'|'environment'|'none';revision:number;updatedAt:string|null;unreadable:boolean}
