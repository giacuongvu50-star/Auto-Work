import {it,expect,vi} from 'vitest';
import {generateVideoScript} from './videoScript';
import type {LLMProvider,PlanTask} from '@gravity/core';
it('截断不返回不完整脚本，也不切换视频类型',async()=>{
 const complete=vi.fn().mockResolvedValue({finishReason:'length',content:'{}'});
 await expect(generateVideoScript({complete} as unknown as LLMProvider,{topic:'发布检查'} as PlanTask,'资料',{taskId:'t',type:'narrated',duration:60})).rejects.toThrow('未完整');
 expect(complete.mock.calls[0][0].messages[0].content).toContain('无人出镜');expect(complete).toHaveBeenCalledTimes(1);
});
it('完整脚本保留类型并解析为编辑草稿',async()=>{
 const complete=vi.fn().mockResolvedValue({finishReason:'stop',content:JSON.stringify({type:'visual',script:'镜头从设备侧面缓慢推近，指示灯亮起。',continuity:'',scenes:[]})});
 const result=await generateVideoScript({complete} as unknown as LLMProvider,{topic:'设备'} as PlanTask,'资料',{taskId:'t',type:'visual',duration:5});
 expect(result.type).toBe('visual');expect(result.script).toContain('指示灯');
});

it('视频脚本携带任务原话，不只依赖旧文案',async()=>{
 const complete=vi.fn().mockResolvedValue({finishReason:'stop',content:JSON.stringify({type:'visual',script:'固定机位，窗外下雨。',continuity:'',scenes:[]})});
 await generateVideoScript({complete} as unknown as LLMProvider,{topic:'日常'} as PlanTask,'旧版营销文案',{taskId:'t',type:'visual',duration:5},'只拍窗外的雨，不出现人物，不加旁白');
 const data=JSON.parse(complete.mock.calls[0][0].messages[1].content);
 expect(data.creativeContext).toBe('只拍窗外的雨，不出现人物，不加旁白');
 expect(data.source).toBe('旧版营销文案');
});
