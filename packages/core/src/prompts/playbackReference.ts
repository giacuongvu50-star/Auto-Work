import {creativeVisionPrompt} from './referenceCreative';
export function playbackReferenceVisionPrompt(times:number[]):string {
 return creativeVisionPrompt('video',false)+'\n输入是网页播放器的离散采样画面，时间（秒）：'+times.map(t=>t.toFixed(2)).join(',')+'。只依据可见画面；没有声音和连续运动证据。不能把离散画面推断成已核验的完整镜头、原作者提示词或制作模型。';
}
