import {it,expect,vi} from 'vitest';
import {continueCreativeConversation,parseCreativeConversationReply} from './creativeConversation';
const reply={message:'可以把重点放在计划书之后的工作。',question:'你更想先看到哪一幕？',suggestions:['先看结果'],ideas:[{title:'接着做',opening:'计划书之后，怎么做？',visual:'同一份计划书继续转方案和PPT',feeling:'像有人接着把工作做下去'}],understanding:'测试App的计划书案例',uncertain:['还没有完整操作录屏'],proposal:null};
it('解析日常表达和具体草案，不要求填完整简报',()=>{expect(parseCreativeConversationReply('```json\n'+JSON.stringify(reply)+'\n```','xiaohongshu')).toMatchObject({ideas:reply.ideas,uncertain:reply.uncertain});});
it('拒绝超量问题、错误平台和不完整构想',()=>{expect(()=>parseCreativeConversationReply(JSON.stringify({...reply,question:'谁？为什么？'}),'xiaohongshu')).toThrow();expect(()=>parseCreativeConversationReply(JSON.stringify({...reply,ideas:[{title:'空泛风格'}]}),'xiaohongshu')).toThrow();});
it('把用户澄清、历史、材料元数据交给模型，保留事实边界',async()=>{const complete=vi.fn().mockResolvedValue({content:JSON.stringify(reply)});await continueCreativeConversation({complete} as any,{topic:'微信报表',kind:'image',platform:'xiaohongshu',materials:[{title:'微信图片.jpg',type:'image'}],messages:[{role:'user',text:'是钳多多测试App的计划书案例，不是微信报表'}]});const input=complete.mock.calls[0][0];expect(input.messages[1].content).toContain('不是微信报表');expect(input.messages[0].content).toContain('文件名不能证明');expect(input.messages[0].content).toContain('最多问一个');});
it('截断结果不进入下一步',async()=>{await expect(continueCreativeConversation({complete:async()=>({content:'{}',finishReason:'length'})} as any,{topic:'做饭',kind:'video',platform:'xiaohongshu',materials:[],messages:[]})).rejects.toThrow('未完成');});
const proposal={purpose:'account',platform:'xiaohongshu',background:'学做饭',audience:'',goal:'分享学习过程',resources:'手机',presence:'hands',direction:'record',effect:'steps',preferences:''};
it('第二轮必须收敛，修复一次后清空后续问题并保留暂定事项',async()=>{
 const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify(reply)}).mockResolvedValueOnce({content:JSON.stringify({...reply,proposal})});
 const result=await continueCreativeConversation({complete} as any,{topic:'做饭',goal:'分享过程',kind:'video',platform:'xiaohongshu',materials:[],messages:[{role:'user',text:'自然一点'}],userTurns:2});
 expect(complete).toHaveBeenCalledTimes(2);expect(result.proposal?.goal).toBe('分享学习过程');expect(result.question).toBe('');expect(result.suggestions).toEqual([]);expect(result.uncertain).toEqual(reply.uncertain);
});
it('直接推荐无需先答题，连续未给草案只重试一次',async()=>{
 const complete=vi.fn().mockResolvedValue({content:JSON.stringify(reply)});
 await expect(continueCreativeConversation({complete} as any,{topic:'做饭',kind:'video',platform:'xiaohongshu',materials:[],messages:[{role:'user',text:'按当前任务推荐样式'}]})).rejects.toThrow('暂未整理');expect(complete).toHaveBeenCalledTimes(2);
});
