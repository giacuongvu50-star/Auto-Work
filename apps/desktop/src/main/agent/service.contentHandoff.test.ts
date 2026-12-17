import { beforeEach,expect,it,vi } from 'vitest';
const state=vi.hoisted(()=>({round:0,persisted:false,fail:false,events:[] as {type:string;result?:string}[]}));
const payload={schema:'gravity.content-handoff.v1',profileId:'p',draft:{date:'2026-10-16',channel:'xiaohongshu',format:'note',topic:'主题',goal:'收藏',title:'标题',body:'正文',mediaKind:'images'}};
vi.mock('../events',()=>({emitToRenderer:(_channel:string,event:{type:string;result?:string})=>{if(event.type==='tool-end'&&event.result)expect(state.persisted).toBe(true);state.events.push(event);}}));
vi.mock('../chat/memory/chatMemory',()=>({chatMemoryContext:()=> 'context',checkChatMemory:async()=>({messages:[],memory:{revision:0,enabled:true,archives:[]}})}));
vi.mock('../repo',()=>({ensureActiveSession:async()=> 's',getActiveProfile:async()=>({id:'p',name:'用户',kind:'personal'}),listMessages:async()=>[],
 getWorkbenchSnapshot:async()=>({line:'personal',profile:{id:'p',name:'用户',kind:'personal'}}),
 addChatMessage:async(sessionId:string,role:string,content:string,toolName?:string)=>{
  if(toolName==='prepare_content_handoff'){if(state.fail)throw Error('保存失败');state.persisted=true;}
  return {id:'persisted-message',sessionId,role,content,toolName};
 },
}));
vi.mock('./tools',()=>({TOOL_DEFS:[{name:'prepare_content_handoff'}],TOOL_LABELS:{},executeTool:async()=>({ok:true,stateChanged:false,uiSummary:'作品已整理',resultForLLM:JSON.stringify(payload)})}));
vi.mock('../llmProvider',()=>({currentProvider:()=>({name:'fake',complete:async()=>++state.round===1?{content:'',toolCalls:[{id:'call',name:'prepare_content_handoff',argumentsJson:'{}'}],finishReason:'tool_calls'}:{content:'请核对行动卡。',toolCalls:[],finishReason:'stop'}})}));
import { sendMessage } from './service';
beforeEach(()=>{state.round=0;state.persisted=false;state.fail=false;state.events=[];});
it('行动卡必须先持久化，实时事件使用保存后的消息标识',async()=>{
 await sendMessage('请整理这篇作品');const event=state.events.find(e=>e.type==='tool-end');expect(JSON.parse(event!.result!)).toMatchObject({messageId:'persisted-message',sessionId:'s',schema:'gravity.content-handoff.v1'});
});
it('持久化失败不展示可执行的假成功卡片',async()=>{
 state.fail=true;await sendMessage('请整理这篇作品');expect(state.events.some(e=>e.type==='tool-end'&&e.result)).toBe(false);expect(state.events.some(e=>e.type==='error')).toBe(true);
});
