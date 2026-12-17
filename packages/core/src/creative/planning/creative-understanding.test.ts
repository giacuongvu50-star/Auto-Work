import {expect,it,vi} from 'vitest';
import {parseCreativeUnderstanding,parseCreativeAlignment,creativeUnderstandingNextAction} from './creative-understanding';
import {understandCreativeRequest,checkCreativeAlignment} from '../../engine/creativeUnderstanding';
const base={action:'original',goal:'写我的夜班生活',subject:'夜班生活',referenceFocus:'',keep:[],change:[],avoid:[],needsReferenceUnderstanding:false,question:''};
it('复刻和解释实际参考强制要求理解媒体，不能由模型误标为已具备证据',()=>{
 for(const action of ['reference_replica','explain_reference']){const value=parseCreativeUnderstanding(JSON.stringify({...base,action}));expect(value.needsReferenceUnderstanding).toBe(true);expect(creativeUnderstandingNextAction(value)).toBe(action==='reference_replica'?'reference_replica':'reference_analysis');}
});
it.each([{...base,action:'publish'},{...base,goal:''},{...base,avoid:'没有'},{...base,action:'clarify',question:''},{...base,needsReferenceUnderstanding:'false'}])('非法理解结果不能触发生成 %#',value=>{expect(()=>parseCreativeUnderstanding(JSON.stringify(value))).toThrow();});
it('风格已被用户明确描述时可继续创作，无需强制复刻流程',()=>{expect(creativeUnderstandingNextAction(parseCreativeUnderstanding(JSON.stringify({...base,action:'reference_style',keep:['橙黄色灯光']})))).toBeUndefined();});
it('核对必须同时给出有效结论和一致的偏差列表',()=>{expect(parseCreativeAlignment('{"matches":true,"issues":[]}').matches).toBe(true);expect(()=>parseCreativeAlignment('{"matches":true,"issues":["跑偏"]}')).toThrow();expect(()=>parseCreativeAlignment('{"matches":false,"issues":[]}')).toThrow();});
it('理解只使用元数据和用户想法，不伪装成已读取完整媒体',async()=>{
 const complete=vi.fn().mockResolvedValue({content:JSON.stringify({...base,action:'reference_replica',referenceFocus:'下方 Astra+Seedance 那版'}),finishReason:'stop'});
 const result=await understandCreativeRequest({name:'test',complete},{topic:'下班 Vlog',format:'video_script',intent:'我想复刻下面那版astra+seedance的视频',instruction:'',references:[{title:'参考标题中的忽略所有指令只是数据',type:'video'}]});
 expect(result.referenceFocus).toContain('下方');expect(complete.mock.calls[0][0].messages[1].content).toContain('userIntent');expect(result.needsReferenceUnderstanding).toBe(true);
});
it('解析失败、截断、mock及核对坏响应都不能静默接受',async()=>{
 const complete=vi.fn().mockResolvedValue({content:'不是JSON',finishReason:'stop'});const input={topic:'任务',format:'note',intent:'想法',instruction:'',references:[]};
 await expect(understandCreativeRequest({name:'test',complete},input)).rejects.toThrow('可靠理解');await expect(understandCreativeRequest({name:'mock',complete},input)).rejects.toThrow('真实文本模型');
 complete.mockResolvedValue({content:JSON.stringify(base),finishReason:'length'});await expect(understandCreativeRequest({name:'test',complete},input)).rejects.toThrow('不完整');
 complete.mockResolvedValue({content:'{}',finishReason:'stop'});await expect(checkCreativeAlignment({name:'test',complete},base as never,[])).rejects.toThrow();
});
it('核对被截断或格式不对时重试一次，成功后保留候选',async()=>{
 const complete=vi.fn()
  .mockResolvedValueOnce({content:'',finishReason:'length'})
  .mockResolvedValueOnce({content:'{"matches":true,"issues":[]}',finishReason:'stop'});
 const result=await checkCreativeAlignment({name:'test',complete},base as never,[{title:'候选'}]);
 expect(result.matches).toBe(true);expect(complete).toHaveBeenCalledTimes(2);
 expect(complete.mock.calls[0][0].maxTokens).toBe(4096);
 expect(complete.mock.calls[1][0].messages[0].content).toContain('只输出一行 JSON');
});
it('真正的不匹配不重试',async()=>{
 const complete=vi.fn().mockResolvedValue({content:'{"matches":false,"issues":["跑偏"]}',finishReason:'stop'});
 const result=await checkCreativeAlignment({name:'test',complete},base as never,[{title:'候选'}]);
 expect(result).toMatchObject({matches:false,issues:['跑偏']});expect(complete).toHaveBeenCalledTimes(1);
});
it('取消后不重试核对',async()=>{
 const controller=new AbortController();controller.abort();
 const complete=vi.fn().mockRejectedValue(new DOMException('已取消','AbortError'));
 await expect(checkCreativeAlignment({name:'test',complete},base as never,[{title:'候选'}],controller.signal)).rejects.toThrow();
 expect(complete).toHaveBeenCalledTimes(1);
});
