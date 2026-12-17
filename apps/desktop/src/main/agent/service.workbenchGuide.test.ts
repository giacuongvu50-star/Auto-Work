import { beforeEach,expect,it,vi } from 'vitest';
const m=vi.hoisted(()=>({round:0,diagnosed:false,prompts:[] as string[]}));
vi.mock('../events',()=>({emitToRenderer:()=>{}}));
vi.mock('../chat/memory/chatMemory',()=>({chatMemoryContext:()=> 'context',checkChatMemory:async()=>({messages:[],memory:{revision:0,enabled:true,archives:[]}})}));
vi.mock('../repo',()=>({ensureActiveSession:async()=> 's',getActiveProfile:async()=>({id:'p',name:'产品',kind:'product'}),listMessages:async()=>[],
 getWorkbenchSnapshot:async()=>({line:'product',profile:{id:'p',name:'产品',kind:'product',problem:'解决麻烦',targetUsers:'开发者'},diagnosis:m.diagnosed?{id:'d',summary:'产品诊断',readiness:'ready'}:null,strategy:null,activePlan:null}),
 addChatMessage:async(sessionId:string,role:string,content:string)=>({id:'message',sessionId,role,content}),
}));
vi.mock('./tools',()=>({TOOL_DEFS:[{name:'diagnose_product'}],TOOL_LABELS:{},executeTool:async()=>{m.diagnosed=true;return {ok:true,stateChanged:true,uiSummary:'已诊断',resultForLLM:'已保存诊断'};}}));
vi.mock('../llmProvider',()=>({currentProvider:()=>({name:'fake',complete:async(request:{messages:{role:string;content:string}[]})=>{
 m.prompts.push(request.messages[0].content);
 return ++m.round===1?{content:'',toolCalls:[{id:'call',name:'diagnose_product',argumentsJson:'{}'}],finishReason:'tool_calls'}:{content:'诊断已保存，下一步一起核对推广方向。',toolCalls:[],finishReason:'stop'};
}})}));
import { sendMessage } from './service';
beforeEach(()=>{m.round=0;m.diagnosed=false;m.prompts=[];});
it('对话工具保存后本轮立即切换到下一步引导，保留逐步提问规则',async()=>{
 await sendMessage('请诊断我的产品');expect(m.prompts).toHaveLength(2);
 expect(m.prompts[0]).toContain('"stage":"direction"');expect(m.prompts[1]).toContain('"stage":"strategy"');
 expect(m.prompts[1]).toContain('一个主问题');expect(m.prompts[1]).toContain('用户已回答的信息直接沿用');
});
