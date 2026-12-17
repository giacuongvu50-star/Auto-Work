import { useEffect, useRef, useState } from 'react';
import { CHANNELS, CHANNEL_LABELS, PLAN_DIRECTIONS, PLAN_FORMATS, type PlanPreferences, type PlanPreferencesRequest } from '@gravity/core';
import { Button } from '@/components/ui/button';
import './plan-preferences.css';

export default function PlanPreferencesDialog() {
  const [request, setRequest] = useState<PlanPreferencesRequest | null>(null);
  const [value, setValue] = useState<PlanPreferences>({ directions: [], formats: [], instructions: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const api = window.gravity.planPreferences;
    if (!api) return;
    let alive = true;
    let revision = 0;
    const receive = (next: PlanPreferencesRequest | null) => {
      if (!alive) return;
      setRequest(next); setError(''); setBusy(false);
      if (next) setValue(next.preferences);
    };
    const off = api.subscribe(next => { revision++; receive(next); });
    void api.pending().then(next => { if (!revision) receive(next); }).catch(() => {});
    return () => { alive = false; off(); };
  }, []);
  useEffect(() => {
    if (request && !dialog.current?.open) dialog.current?.showModal();
    if (!request && dialog.current?.open) dialog.current.close();
  }, [request]);
  async function answer(cancel = false) {
    if (!request || busy) return;
    setBusy(true); setError('');
    try { await window.gravity.planPreferences.answer(request.id, cancel ? null : {...value,directions:value.directions.map(d => d.trim()).filter(Boolean)}); setRequest(null); }
    catch (e) { setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : '保存失败，请重试'); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="gravity-plan-preferences" aria-labelledby="plan-preferences-title" onCancel={e => { e.preventDefault(); void answer(true); }}>
    {request && <form onSubmit={e => { e.preventDefault(); void answer(); }}>
      <header><h2 id="plan-preferences-title">{request.fromConversation ? "核对已聊定的计划" : "接下来 7 天，你想做什么内容？"}</h2><p>{request.profileName} · {request.fromConversation ? "已根据前面的讨论预填，可以直接确认或修改。" : "确认方向后再安排选题与发布节奏。"}</p></header>
      <div className="gravity-plan-preferences-body">
        {request.fromConversation && <label className="gravity-plan-preferences-custom gravity-plan-preferences-short">内容方向
          <textarea aria-label="内容方向" rows={2} value={value.directions.join('\n')} placeholder="这次具体想做什么内容？每行一个方向。" onChange={e => setValue(v => ({...v,directions:e.target.value.split('\n')}))}/>
        </label>}
        {!request.fromConversation && <fieldset><legend>内容方向 <span>可多选</span></legend><div className="gravity-plan-preferences-options">{PLAN_DIRECTIONS.map(direction => <label key={direction}><input type="checkbox" checked={value.directions.includes(direction)} onChange={e => setValue(v => ({ ...v, directions: e.target.checked ? [...v.directions, direction] : v.directions.filter(x => x !== direction) }))}/>{direction}</label>)}</div></fieldset>}
        <fieldset><legend>内容形式 <span>可多选</span></legend><div className="gravity-plan-preferences-options">{PLAN_FORMATS.filter(f => request.fromConversation || f.value !== 'answer').map(format => <label key={format.value}><input type="checkbox" checked={value.formats.includes(format.value)} onChange={e => setValue(v => ({ ...v, formats: e.target.checked ? [...v.formats, format.value] : v.formats.filter(x => x !== format.value) }))}/>{format.label}</label>)}</div><p>{request.fromConversation ? "已选中讨论中确定的形式；尚未确定时，请选择本次要做的形式。" : "不选则按渠道安排。只选择长文时，不会安排抖音等不支持长文的渠道。"}</p></fieldset>
        {request.fromConversation && <>
          <fieldset><legend>发布平台</legend><div className="gravity-plan-preferences-options">{CHANNELS.map(channel => <label key={channel}><input type="checkbox" checked={value.channels?.includes(channel) ?? false} onChange={e => setValue(v => ({...v,channels:e.target.checked ? [...(v.channels ?? []),channel] : v.channels?.filter(c => c !== channel)}))}/>{CHANNEL_LABELS[channel]}</label>)}</div></fieldset>

          <label className="gravity-plan-preferences-field">发布节奏<input aria-label="发布节奏" value={value.cadence ?? ''} maxLength={200} placeholder="尚未确定，可补充或按已有策略安排" onChange={e => setValue(v => ({...v,cadence:e.target.value}))}/></label>
        </>}
        <label className="gravity-plan-preferences-custom">补充要求 <span>{request.fromConversation ? "可修改" : "也可以只填写这里"}</span><textarea maxLength={2000} rows={4} value={value.instructions} onChange={e => setValue(v => ({ ...v, instructions: e.target.value }))} placeholder="可以补充已聊定的细节，或说明这次不想安排的内容。" /></label>
        {request.fromConversation && request.conversation && <details><summary>查看讨论原文</summary><p className="whitespace-pre-wrap">{request.conversation}</p></details>}
          <div className="gravity-plan-preferences-fields">
            <label>本批篇数<input aria-label="本批篇数" type="number" min={1} max={7} value={value.taskCount ?? ''} placeholder="未确定，按发布节奏" onChange={e => setValue(v => ({...v,taskCount:e.target.value ? Number(e.target.value) : undefined}))}/></label>
            <label>第一条日期<input aria-label="第一条日期" type="date" value={value.startDate ?? ''} onChange={e => setValue(v => ({...v,startDate:e.target.value || undefined}))}/></label>
          </div>
        <p className="gravity-plan-preferences-note">30 天目标保持方向，每次只安排一周。新任务会加入现有计划，已有内容会保留。</p>
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </div>
      <footer><Button type="button" variant="outline" disabled={busy} onClick={() => void answer(true)}>暂不生成</Button><Button type="submit" disabled={busy || (!value.directions.some(d => d.trim()) && !value.instructions.trim()) || !!request.fromConversation && (!value.directions.some(d => d.trim()) || !value.formats.length || !value.channels?.length)}>{busy ? '正在确认…' : request.fromConversation ? '确认并创建计划' : '按这些偏好生成计划'}</Button></footer>
    </form>}
  </dialog>;
}
