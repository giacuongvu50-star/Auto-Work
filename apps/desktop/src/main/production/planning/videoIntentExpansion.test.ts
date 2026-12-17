import {expect,it,vi} from 'vitest';
import {expandVideoIntent} from './videoIntentExpansion';
it('只传当前想法和模式，不带入旧任务背景',async()=>{
 const complete=vi.fn().mockResolvedValue({content:' 保留原片效果，可以露脸。 ',finishReason:'stop'});
 expect(await expandVideoIntent({complete} as any,'复刻下半部分，可以露脸','reference')).toBe('保留原片效果，可以露脸。');
 const request=complete.mock.calls[0][0];
 expect(JSON.parse(request.messages[1].content)).toEqual({mode:'reference',intent:'复刻下半部分，可以露脸'});
 expect(request.messages[0].content).toContain('你没有看过视频');
});
it('无效输入不调用模型，空白和截断输出不能采用',async()=>{
 const complete=vi.fn();const provider={complete} as any;
 await expect(expandVideoIntent(provider,'','idea')).rejects.toThrow();expect(complete).not.toHaveBeenCalled();
 complete.mockResolvedValue({content:'',finishReason:'stop'});await expect(expandVideoIntent(provider,'日常','idea')).rejects.toThrow('不完整');
 complete.mockResolvedValue({content:'未完成',finishReason:'length'});await expect(expandVideoIntent(provider,'日常','idea')).rejects.toThrow('不完整');
});
