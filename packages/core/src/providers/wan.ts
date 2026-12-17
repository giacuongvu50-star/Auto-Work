import {applyVideoWatermarkRule} from '../prompts/videoVisualRules';
/** Stable internal operation paths (retained for saved jobs/older clients). The server maps them to the selected Wan service. */
export const WAN_CREATE_PATH = '/v1/wan/api/v1/services/aigc/video-generation/video-synthesis';
export const WAN_QUERY_PATH = '/v1/wan/api/v1/tasks/';
export const WAN_MODEL = 'wan3.0-video' as const;
export function wanInput(raw: unknown): Record<string, any> {
  const b = raw as any, p = b?.parameters, input = b?.input;
  if (b?.model !== WAN_MODEL || !p || !['480P','720P','1080P'].includes(p.resolution) ||
      !['16:9','9:16'].includes(p.ratio) || !Number.isInteger(p.duration) || p.duration < 2 || p.duration > 30 ||
      typeof input?.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 12000 ||
      p.audio !== undefined && typeof p.audio !== 'boolean') throw Error('Wan 视频参数无效');
  const media = input.media ?? [];
  if (!Array.isArray(media) || media.length > 3) throw Error('Wan 参考素材数量无效');
  let videos=0, images=0,first=0,last=0;
  const checked = media.map((m: any) => {
    const video = m?.type === 'reference_video';
    if (video) videos++; else if (m?.type === 'reference_image') images++; else if(m?.type==='first_frame')first++;else if(m?.type==='last_frame')last++;else throw Error('Wan 参考素材类型无效');
    const pattern = video ? /^data:video\/mp4;base64,[A-Za-z0-9+/]+={0,2}$/ : /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
    if (typeof m.url !== 'string' || !pattern.test(m.url) || m.url.length > (video ? 28 : 7)*1024*1024) throw Error('Wan 参考素材格式或大小无效');
    return {type:m.type,url:m.url};
  });
  if(first>1||last>1||last&&!first||(first||last)&&(videos||images))throw Error('Wan 首尾帧不能与参考素材混用，尾帧须与首帧一起提供');
  // 本流程的视频参考经宿主裁为最多 6 秒，输出限制 15 秒，留足总时长空间。
  if (videos > 1 || images > 2 || videos && p.duration > 15) throw Error('Wan 参考视频仅支持最多 15 秒的镜头');
  const prompt=applyVideoWatermarkRule(input.prompt);if(prompt.length>12000)throw Error('视频提示词过长，请精简后重试');
  return {model:WAN_MODEL,input:{prompt,...(checked.length?{media:checked}:{})},parameters:{resolution:p.resolution,ratio:p.ratio,duration:p.duration,audio:p.audio??true,prompt_extend:false,watermark:false}};
}
