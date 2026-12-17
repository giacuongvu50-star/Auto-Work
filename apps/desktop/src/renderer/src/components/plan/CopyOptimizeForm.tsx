import { buildCopyOptimizationInstruction, copyOptimizationConfig, type CopyOptimizationContext } from '@gravity/core';
import { useState } from 'react';
import { Check, Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

export default function CopyOptimizeForm({ number, busy, onGenerate, onCancel, context = 'personal' }: {
  context?: CopyOptimizationContext;
  number: number; busy: boolean; onGenerate: (instruction: string) => void; onCancel: () => void;
}) {
  const config = copyOptimizationConfig(context);
  const { choices } = config;
  const [selected, setSelected] = useState<string[]>([]);
  const [automatic, setAutomatic] = useState(false);
  const [note, setNote] = useState('');
  const canGenerate = automatic || selected.length > 0 || !!note.trim();
  function generate() {
    if (busy || !canGenerate) return;
    const instruction = buildCopyOptimizationInstruction(context, selected, automatic, note);
    onGenerate(instruction);
  }
  return <section className="copy-optimize" aria-label="优化当前方案" aria-busy={busy}>
    <header><h3>{config.video ? "优化视频脚本" : "优化方案"} {number}</h3><p>选出想改善的部分，可多选；也可以直接写下你的想法。</p></header>
    <button type="button" className="copy-optimize-auto" aria-pressed={automatic} disabled={busy} onClick={() => { setAutomatic(!automatic); setSelected([]); }}>
      <Sparkles size={18} aria-hidden="true"/><span><strong>帮我判断</strong><small>{config.automaticHint}</small></span>{automatic && <Check size={18} aria-hidden="true"/>}
    </button>
    <fieldset disabled={busy}><legend>选择优化部分</legend><div className="copy-optimize-options">{choices.map(choice => <label key={choice.id} className="copy-optimize-option" data-selected={selected.includes(choice.id)}>
      <input type="checkbox" checked={selected.includes(choice.id)} onChange={() => { setAutomatic(false); setSelected(previous => previous.includes(choice.id) ? previous.filter(id => id !== choice.id) : [...previous, choice.id]); }}/>
      <span><strong>{choice.title}</strong><small>{choice.hint}</small></span>
    </label>)}</div></fieldset>
    <label className="copy-optimize-note"><span>补充要求 <small>可选，也可单独填写</small></span><Textarea value={note} disabled={busy} maxLength={1200} rows={3} placeholder={config.placeholder} onChange={event => setNote(event.target.value)}/></label>
    <p className="copy-optimize-help">生成后先预览，保存才替换当前方案，其他方案不变。</p>
    <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy || !canGenerate} onClick={generate}>{busy ? <Loader2 className="size-4 animate-spin"/> : <Sparkles className="size-4"/>}{busy ? '正在优化…' : '生成优化稿'}</Button><Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>取消</Button></div>
  </section>;
}
