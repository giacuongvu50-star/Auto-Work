import { useId, useState } from 'react';
import {isIndependentCreation} from '@gravity/core';
import type { PlanTask } from '@gravity/core';
import { imageIdeaSuggestions } from '../../../../../../../../packages/core/src/prompts/imageIdeaSuggestions';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import './image-workflow.css';

export type ImageWorkflowStep = 'idea' | 'plan' | 'preview';
export default function ImageWorkflowGuide({ task, step, onStep, idea, onIdea, purpose, onPurpose, busy, readOnly, hasResult, hasPlan, onPrepare, onOpenAssets }: {
  task?: PlanTask; step: ImageWorkflowStep; onStep: (step: ImageWorkflowStep) => void;
  idea: string; onIdea: (value: string) => void; purpose: string; onPurpose: (value: 'cover' | 'illustration') => void;
  busy: boolean; readOnly: boolean; hasResult: boolean; hasPlan: boolean; onPrepare: () => void; onOpenAssets?: () => void;
}) {
  const id = useId();
  const independent=!!task&&isIndependentCreation(task);
  const suggestions = task&&!independent ? imageIdeaSuggestions(task) : [];
  const [pending, setPending] = useState('');
  function choose(value: string) {
    if (idea.trim() && !suggestions.some(s => s.intent === idea)) setPending(value);
    else onIdea(value);
  }
  return <section className="image-workflow" aria-label="图片制作流程">
    <nav aria-label="图片制作步骤">{([['idea', '想法与用途'], ['plan', '核对方案并生成'], ['preview', '查看图片']] as const).map(([key, title], index) =>
      <button key={key} type="button" aria-current={step === key ? 'step' : undefined} disabled={key === 'preview' && !hasResult} onClick={() => onStep(key)}><span>{index + 1}</span>{title}</button>
    )}</nav>
    {step === 'idea' && <div className="image-workflow-brief">
      <h3>{independent ? '你打算做什么图片？' : task ? `这次为「${task.topic}」做什么图片？` : '先选择一条图片任务'}</h3>
      <p>直接写下想法，主体、用途和风格都由你决定。参考图可在核对方案时添加。</p>
      <fieldset disabled={busy || readOnly || !task}>
        {!independent&&<legend>可以从这些方向开始</legend>}
        <div className="image-workflow-ideas">{suggestions.map(item => <button key={item.id} type="button" aria-pressed={idea === item.intent} onClick={() => choose(item.intent)}><strong>{item.title}</strong><span>{item.description}</span></button>)}</div>
        {pending && <div role="status" className="image-workflow-replace"><p>你已经写了想法，选择如何加入这个方向。</p><Button variant="outline" onClick={() => { onIdea(`${idea}\n${pending}`); setPending(''); }}>补充到原想法</Button><Button variant="outline" onClick={() => { onIdea(pending); setPending(''); }}>替换原想法</Button><Button variant="ghost" onClick={() => setPending('')}>取消</Button></div>}
        <label htmlFor={`${id}-idea`}>你希望图片表达什么</label>
        <Textarea id={`${id}-idea`} value={idea} maxLength={3000} onChange={e => onIdea(e.target.value)} placeholder={independent ? '描述主体、场景、用途和喜欢的风格；之后仍可修改。' : task ? `围绕「${task.topic}」，描述要表现的主体、画面和风格。` : '选择任务后，在这里补充画面想法。'}/>
        <div className="image-workflow-purpose" role="group" aria-label="图片用途">{([['cover', '封面', '突出作品主题'], ['illustration', '正文配图', '解释观点或展示场景']] as const).map(([value, title, note]) => <label key={value}><input type="radio" name={`${id}-purpose`} checked={purpose === value} onChange={() => onPurpose(value)}/><span><strong>{title}</strong><small>{note}</small></span></label>)}</div>
        <div className="image-workflow-actions"><Button disabled={!idea.trim() || !purpose} onClick={onPrepare}>{busy ? '正在整理图片方案…' : hasPlan ? '按新想法更新方案' : '根据想法整理图片方案'}</Button><Button variant="ghost" onClick={() => onStep('plan')}>直接编辑图片方案</Button></div>
      </fieldset>
      <p className="image-workflow-note">这一步只整理文字方案。核对画面、张数和生成设置后，由你开始生图。</p>
    </div>}
    {step === 'plan' && <p className="image-workflow-note">先核对每张图片的描述与设置。多图可以先生成一张试样，确认效果后再继续；生成的图片会自动加入素材库。</p>}
    {step === 'preview' && <div className="image-workflow-actions"><p>生成记录与文件已保留。检查画面和文字，需要调整时回到方案重做。</p><Button variant="outline" onClick={() => onStep('plan')}>返回方案调整</Button>{onOpenAssets && <Button onClick={onOpenAssets}>到素材库查看</Button>}</div>}
  </section>;
}
