import {it,expect} from 'vitest';
import {mediaInput} from '../../ai/mediaInput';
import {wanInput,WAN_CREATE_PATH} from '../../../../../packages/core/src/providers/wan';
import {applyVideoWatermarkRule,VIDEO_NO_WATERMARK_RULE,VIDEO_NO_WATERMARK_RULE_EN} from '../../../../../packages/core/src/prompts/videoVisualRules';
import {videoDirectionMethod} from '../../../../../packages/core/src/prompts/videoDirection';
it.each(['wan3.0-video','MiniMax-H3','MiniMax-Hailuo-2.3'])('导演规则对%s统一规定无水印，不以参考复刻为例外',model=>{
 const rule=videoDirectionMethod(model);expect(rule).toContain('所有视频、所有镜头');expect(rule).toContain('不复制、不保留、不重绘');
});
it('Wan普通生成与参考素材均附带规则，接口水印关闭，重复校验不累加',()=>{
 const raw={model:'wan3.0-video',input:{prompt:'复刻人物走路',media:[{type:'reference_video',url:'data:video/mp4;base64,AAAA'}]},parameters:{duration:8,resolution:'720P',ratio:'9:16'}};
 const body=wanInput(raw);expect(body.input.prompt).toContain(VIDEO_NO_WATERMARK_RULE);expect(body.parameters.watermark).toBe(false);expect(wanInput(body)).toEqual(body);expect(mediaInput(WAN_CREATE_PATH,raw).body).toEqual(body);
});
it('H3和Hailuo服务器最终请求也带无水印规则',()=>{
 const h=mediaInput('/v2/video_generation',{model:'MiniMax-H3',resolution:'768P',duration:8,ratio:'9:16',content:[{type:'text',text:'A person walks.'}]}).body;
 expect((h.content as any[])[0].text).toContain(VIDEO_NO_WATERMARK_RULE_EN);expect(mediaInput('/v2/video_generation',h).body).toEqual(h);
 const v=mediaInput('/v1/video_generation',{model:'MiniMax-Hailuo-2.3',resolution:'768P',duration:6,prompt:'人物走路'}).body;
 expect(v.prompt).toContain(VIDEO_NO_WATERMARK_RULE);
});
it('规则保留原场景且幂等',()=>{
 const prompt='人物从门内走出，保持无对白。';const result=applyVideoWatermarkRule(prompt);expect(result).toContain(prompt);expect(applyVideoWatermarkRule(result)).toBe(result);
});
