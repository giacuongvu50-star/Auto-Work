import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

export interface DraftMaterialReply { question: string; answer: string }

export default function DraftMaterialPrompt({question, busy, onContinue}: {
  question: string; busy: boolean; onContinue: (reply: DraftMaterialReply) => void;
}) {
  const [answer, setAnswer] = useState('');
  const id = useId();
  return <fieldset disabled={busy} className="space-y-3 rounded-lg border border-border p-4">
    <legend className="px-1 text-sm font-semibold">写稿前补一份素材</legend>
    <label htmlFor={id}>{question}</label>
    <Textarea id={id} rows={3} maxLength={2000} value={answer} onChange={e=>setAnswer(e.target.value)} />
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={!answer.trim()} onClick={()=>onContinue({question,answer:answer.trim()})}>用这份素材生成</Button>
      <Button size="sm" variant="outline" onClick={()=>onContinue({question,answer:''})}>跳过，按已有资料生成</Button>
    </div>
  </fieldset>;
}
