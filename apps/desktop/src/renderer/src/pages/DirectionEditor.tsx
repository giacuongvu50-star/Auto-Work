import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronDown, Plus, X } from 'lucide-react';
import { CHANNELS, channelLabel, type Strategy } from '@gravity/core';
import ChannelIcon from '@/components/layout/ChannelIcon';
import { Button } from '@/components/ui/button';
import { useWorkbenchState } from '@/components/workbench/useWorkbenchState';
import type { WbState } from '@/components/workbench/StatePanel';

function TextField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const resize = () => { element.style.height = 'auto'; element.style.height = `${element.scrollHeight + 2}px`; };
    resize();
    let frame = 0;
    let width = element.parentElement?.getBoundingClientRect().width;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
      const nextWidth = entries[0]?.contentRect.width;
      if (nextWidth === width) return;
      width = nextWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(resize);
    });
    if (element.parentElement) observer?.observe(element.parentElement);
    return () => { observer?.disconnect(); cancelAnimationFrame(frame); };
  }, [value]);
  return <textarea ref={ref} aria-label={label} rows={1} value={value} onChange={event => onChange(event.target.value)} />;
}

export default function DirectionEditor({ strategy, disabled, details, onDetails, onDiscuss, onContinue }: {
  strategy: Strategy;
  disabled: boolean;
  details: boolean;
  onDetails: () => void;
  onDiscuss: () => void;
  onContinue: () => void;
}) {
  const { apply } = useWorkbenchState();
  const [draft, setDraft] = useState(strategy);
  const [base, setBase] = useState(strategy);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState(false);
  const mounted = useRef(true);
  const operation = useRef(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(base);
  const changedElsewhere = JSON.stringify(strategy) !== JSON.stringify(base);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!dirty) { setBase(strategy); setDraft(strategy); }
  }, [strategy, dirty]);
  const locked = disabled || saving;
  const update = (next: Strategy) => { setDraft(next); setMessage(''); setFailure(false); };
  const topics = draft.kind === 'product' ? draft.topicDirections : draft.contentPillars;
  const setTopics = (values: string[]) => update(draft.kind === 'product' ? { ...draft, topicDirections: values } : { ...draft, contentPillars: values });
  const discard = () => { setDraft(strategy); setBase(strategy); setMessage(''); setFailure(false); };

  async function commit(action: 'save' | 'confirm' | 'discuss') {
    if (locked || operation.current) return;
    if (dirty && changedElsewhere) { setFailure(true); setMessage('方向已在其他地方更新。请先载入最新方向，再继续修改。'); return; }
    if (dirty && (!(draft.kind === 'product' ? draft.positioning : draft.persona).trim() || !topics.some(text => text.trim()) || !draft.channelPriority.length)) {
      setFailure(true); setMessage('请填写定位、至少一项内容方向，并选择一个发布渠道。'); return;
    }
    operation.current = true; setSaving(true); setMessage(''); setFailure(false);
    try {
      if (dirty) {
        const cleaned = draft.kind === 'product'
          ? { ...draft, positioning: draft.positioning.trim(), personas: draft.personas.map(s => s.trim()).filter(Boolean), topicDirections: topics.map(s => s.trim()).filter(Boolean) }
          : { ...draft, persona: draft.persona.trim(), contentPillars: topics.map(s => s.trim()).filter(Boolean) };
        const next = await window.gravity.workbench.updateStrategy(draft.id, cleaned) as WbState;
        if (!mounted.current) return;
        if (next.profile?.id !== strategy.profileId || !next.strategy || next.strategy.id !== strategy.id) throw new Error('当前工作空间或方向已变化，请刷新后重试。');
        setBase(next.strategy); setDraft(next.strategy); apply(next);
        setMessage('修改已保存');
      }
      if (action === 'confirm') {
        const next = await window.gravity.workbench.confirmStrategy(strategy.id) as WbState;
        if (!mounted.current) return;
        if (next.profile?.id !== strategy.profileId) return;
        apply(next); onContinue();
      } else if (action === 'discuss') onDiscuss();
    } catch (error) {
      if (mounted.current) { setFailure(true); setMessage(error instanceof Error ? error.message : '保存失败，请重试。'); }
    } finally {
      operation.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  return <div className="gravity-direction-editor">
    <p className="gravity-planning-note">文字可以直接修改，渠道可以点选。{strategy.confirmedAt ? '当前方向已确认。' : '核对后，再确认采用。'}</p>
    <fieldset disabled={locked} className="gravity-direction-fields">
      <section className="gravity-direction-row"><h3>{draft.kind === 'product' ? '一句话定位' : '你想做的账号'}</h3><TextField label={draft.kind === 'product' ? '一句话定位' : '你想做的账号'} value={draft.kind === 'product' ? draft.positioning : draft.persona} onChange={value => update(draft.kind === 'product' ? { ...draft, positioning: value } : { ...draft, persona: value })} /></section>
      <section className="gravity-direction-row"><h3>{draft.kind === 'product' ? '面向谁' : '你的特点'}</h3><TextField label={draft.kind === 'product' ? '面向谁（每行一类人群）' : '你的特点'} value={draft.kind === 'product' ? draft.personas.join('\n') : draft.differentiation} onChange={value => update(draft.kind === 'product' ? { ...draft, personas: value.split('\n') } : { ...draft, differentiation: value })} /></section>
      <section className="gravity-direction-row"><h3>主要聊什么</h3><div className="gravity-direction-topics">{topics.map((topic, index) => <div className="gravity-direction-topic" key={index}><TextField label={`内容方向 ${index + 1}`} value={topic} onChange={value => setTopics(topics.map((item, i) => i === index ? value : item))} /><Button type="button" variant="ghost" size="icon" aria-label={`删除内容方向 ${index + 1}`} onClick={() => setTopics(topics.filter((_, i) => i !== index))}><X size={16} /></Button></div>)}<Button type="button" variant="ghost" onClick={() => setTopics([...topics, ''])}><Plus size={16} />添加内容方向</Button></div></section>
      <section className="gravity-direction-row"><div><h3>先在哪发布</h3><p className="gravity-planning-note">按优先级排列</p></div><div><div className="gravity-direction-channels" aria-label="发布渠道">{[...draft.channelPriority, ...CHANNELS.filter(c => !draft.channelPriority.includes(c))].map(channel => {
        const index = draft.channelPriority.indexOf(channel);
        return <div key={channel} className="gravity-direction-channel" data-selected={index >= 0}><button type="button" aria-label={channelLabel(channel)} aria-pressed={index >= 0} onClick={() => update({ ...draft, channelPriority: index >= 0 ? draft.channelPriority.filter(c => c !== channel) : [...draft.channelPriority, channel] })}><ChannelIcon channel={channel} size={36} /><span>{channelLabel(channel)}<small>{index >= 0 ? `第 ${index + 1} 优先` : '点击选择'}</small></span>{index >= 0 && <Check size={16} aria-hidden />}</button>{index >= 0 && <div className="gravity-direction-channel-order"><button type="button" disabled={index === 0} aria-label={`提高${channelLabel(channel)}优先级`} onClick={() => { const channels = [...draft.channelPriority]; [channels[index - 1], channels[index]] = [channels[index], channels[index - 1]]; update({ ...draft, channelPriority: channels }); }}><ArrowLeft size={14} /></button><button type="button" disabled={index === draft.channelPriority.length - 1} aria-label={`降低${channelLabel(channel)}优先级`} onClick={() => { const channels = [...draft.channelPriority]; [channels[index + 1], channels[index]] = [channels[index], channels[index + 1]]; update({ ...draft, channelPriority: channels }); }}><ArrowRight size={14} /></button></div>}</div>;
      })}</div></div></section>
    </fieldset>
    {dirty && changedElsewhere && <p role="alert">方向已有更新。<Button variant="link" disabled={saving} onClick={discard}>载入最新方向</Button></p>}
    {message && <p role={failure ? 'alert' : 'status'} className="gravity-direction-feedback">{message}</p>}
    <footer className="gravity-direction-footer"><div className="gravity-planning-actions">
      {dirty ? <Button disabled={locked || changedElsewhere} onClick={() => void commit('save')}>{saving ? '正在保存…' : '保存修改'}</Button> : strategy.confirmedAt ? <Button disabled={locked} onClick={onContinue}>继续安排内容<ArrowRight size={16} /></Button> : <Button disabled={locked} onClick={() => void commit('confirm')}>{saving ? '正在确认…' : '确认采用这个方向'}<Check size={16} /></Button>}
      <Button variant="outline" disabled={locked || dirty && changedElsewhere} onClick={() => void commit('discuss')}>{dirty ? '保存修改后聊聊' : '想调整，先聊聊'}</Button>
      {dirty && <Button variant="ghost" disabled={locked} onClick={discard}>撤销修改</Button>}
    </div><Button variant="ghost" disabled={locked || dirty} aria-expanded={details} onClick={onDetails}>查看完整方向<ChevronDown size={16} /></Button></footer>
  </div>;
}
