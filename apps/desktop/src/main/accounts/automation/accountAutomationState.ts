import { createHash } from 'node:crypto';
import type { AccountAutomationState } from '@gravity/core';
import { getSetting,setSetting } from '../../storage';
import { chatMemoryContext } from '../../chat/memory/chatMemory';
export interface AutomationSaved extends AccountAutomationState {revision:number;topicKey?:string;commentKey?:string;records:Record<string,{nextAt:number;assetId?:string;accountId:string;profileUrl:string|null;url:string}>}
export const automationKey=()=> 'account-auto:'+createHash('sha256').update(chatMemoryContext()).digest('hex');
export function readAutomationSaved():AutomationSaved{
 let saved:Partial<AutomationSaved>={};try{saved=JSON.parse(getSetting(automationKey())??'{}')??{};}catch{}
 return {enabled:saved.enabled!==false,running:false,revision:saved.revision??0,records:saved.records??{},topicKey:saved.topicKey,commentKey:saved.commentKey,
 topics:saved.topics??{message:'将按你的起号方向自动准备选题'},comments:saved.comments??{message:'发布作品后，自动读取已连接账号的评论'}};
}
const running=new Set<string>();
export function readAccountAutomation():AccountAutomationState{const s=readAutomationSaved();return {enabled:s.enabled,running:running.has(automationKey()),topics:s.topics,comments:s.comments};}
export function markAutomationRunning(value:boolean){if(value)running.add(automationKey());else running.delete(automationKey());}
export function clearAutomationRunning(key:string){running.delete(key);}
export function writeAutomationSaved(state:AutomationSaved){setSetting(automationKey(),JSON.stringify({...state,running:false}));}
