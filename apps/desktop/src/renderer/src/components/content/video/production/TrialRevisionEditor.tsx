import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {Textarea} from '@/components/ui/textarea';

import type {TrialRevisionSuggestion} from './trialRevisionSuggestions';
const preview=(text:string)=>text.length>150?text.slice(0,150)+'…':text;
export default function TrialRevisionEditor({disabled,suggestions,onSubmit,onCancel}:{disabled:boolean;suggestions:TrialRevisionSuggestion[];onSubmit:(revision:string)=>void;onCancel:()=>void}){
 const [selected,setSelected]=useState<string[]>([]),[note,setNote]=useState('');
 const [wholeFilm,setWholeFilm]=useState(false);
 const selectedChoices=suggestions.filter(c=>selected.includes(c.id));
 const revision=[...selectedChoices.map(c=>c.revision),note.trim()].filter(Boolean).join('；');
 const submitted=`${wholeFilm?'调整整片方案':'针对上一版试片修改'}：${revision}。其余已确认要求保持不变；补充的具体要求优先于所选建议。`;
 const tooLong=submitted.length>2000;
 return <section className="production-trial-revision" aria-label="修改试片要求">
  <h4>这版试片，你想改哪里？</h4>
  <p>根据本次要求、首镜分镜和当前试片核对结果整理。只选择你希望修改的部分。</p>
  {suggestions.length?<fieldset disabled={disabled}>
   <legend>针对这版试片的改法（可多选）</legend>
   {suggestions.map(choice=><div key={choice.id}>
    <label><input type="checkbox" checked={selected.includes(choice.id)} onChange={e=>setSelected(previous=>e.target.checked?[...previous,choice.id]:previous.filter(id=>id!==choice.id))}/><span><strong>{choice.label}</strong><span className="production-revision-detail">{preview(choice.detail)}</span><small>{preview(choice.source)}</small></span></label>
    {(choice.detail.length>150||choice.source.length>150)&&<details><summary>查看完整依据</summary><p>{choice.detail}</p><p>{choice.source}</p></details>}
   </div>)}
  </fieldset>:<p>这版试片还没有可用的具体建议。你可以直接写下想改的地方。</p>}
  <label><input type="checkbox" checked={wholeFilm} disabled={disabled} onChange={e=>setWholeFilm(e.target.checked)}/>同时调整剧本、镜长或后续镜头</label>
  <label>补充具体修改<Textarea aria-label="补充具体修改" value={note} maxLength={1200} disabled={disabled} onChange={e=>setNote(e.target.value)} placeholder="说明要调整的动作或时间点。单镜通常为 4–15 整秒，H3 为 5–15 整秒。"/></label>
  {!!revision&&<p className="production-revision-summary"><strong>本次修改：</strong>{[...selectedChoices.map(c=>c.label),note.trim()].filter(Boolean).join('；')}</p>}
  <p className="guided-video-note">先更新文字分镜，核对后再决定是否生成新试片。已有视频会保留。</p>
  {tooLong&&<p role="alert">这次修改内容较多，请减少选项或缩短补充，分次调整。</p>}
  <div className="production-revision-actions"><Button disabled={disabled||!revision||tooLong} onClick={()=>onSubmit(submitted)}>按这些修改更新分镜</Button><Button variant="ghost" disabled={disabled} onClick={onCancel}>取消修改</Button></div>
 </section>;
}
