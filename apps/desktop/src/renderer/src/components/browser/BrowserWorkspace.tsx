import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Globe, Hand, Minus, Plus, RefreshCw, Send, X } from 'lucide-react';
import type { MediaAccount } from '@gravity/core';
import { BROWSER_HOME_URL, type BrowserWorkspaceState, type WorkspaceCommand } from '../../../../shared/browserWorkspace';
import './browser-workspace.css';

const EMPTY: BrowserWorkspaceState = { profileId: '', tabs: [], activeId: null, control: 'human', running: false, message: '打开网站，在这里一起完成任务', entries: [] };
const SITES = [
  ['小红书', 'https://creator.xiaohongshu.com/new/home'],
  ['抖音', 'https://creator.douyin.com/creator-micro/home'],
  ['知乎', 'https://www.zhihu.com/creator'],
  ['B站', 'https://member.bilibili.com/platform/home'],
] as const;
export default function BrowserWorkspace({ profileId, active, obscured = false, taskTitle }: { profileId: string; active: boolean; obscured?: boolean; taskTitle?: string }) {
  const [state, setState] = useState(EMPTY);
  const [address, setAddress] = useState('');
  const addressInput = useRef<HTMLInputElement>(null);
  const addressEditing = useRef(false);
  const addressComposing = useRef(false);
  const [goal, setGoal] = useState('');
  const [text, setText] = useState('');
  const [readOnly, setReadOnly] = useState(true);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [accounts, setAccounts] = useState<MediaAccount[]>([]);
  const [accountId, setAccountId] = useState('');
  const workspace = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null), messages = useRef<HTMLDivElement>(null);
  const tab = state.tabs.find(t => t.id === state.activeId);
  useEffect(() => {
    if (addressEditing.current || addressComposing.current) return;
    const url = tab?.url ?? ''; setAddress(url);
    if (addressInput.current) addressInput.current.value = url;
  }, [tab?.url, tab?.id]);
  useEffect(() => { messages.current?.scrollTo({ top: messages.current.scrollHeight }); }, [state.entries.length]);
  useEffect(() => {
    let alive = true;
    setState(EMPTY); setAccountId('');
    const off = window.gravity.browserWorkspace.onState(next => { if (alive && next.profileId === profileId) setState(next); });
    void window.gravity.browserWorkspace.state(profileId).then(next => { if (alive && next.profileId === profileId) setState(next); }).catch(e => { if (alive) setError(clean(e)); });
    void window.gravity.accounts.list().then(items => { if (alive) setAccounts(items as MediaAccount[]); }).catch(() => {});
    return () => { alive = false; off(); void window.gravity.browserWorkspace.hide(); };
  }, [profileId]);
  useEffect(() => {
    if (!active) { void window.gravity.browserWorkspace.hide(); return; }
    let frame = 0, previous = '';
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (workspace.current) workspace.current.style.height = Math.max(320, window.innerHeight - workspace.current.getBoundingClientRect().top - 20) + "px";
        const rect = viewport.current?.getBoundingClientRect();
        if (!rect) return;
        const modal = !!document.querySelector('[role="dialog"], [role="alertdialog"], [data-browser-obscured="true"]');
        const visible = !obscured && !modal && document.visibilityState === 'visible' && rect.width > 200 && rect.height > 160 && rect.top >= 0 && rect.bottom <= window.innerHeight + 1;
        const bounds = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        const key = JSON.stringify([bounds, visible]);
        if (key === previous) return; previous = key;
        void window.gravity.browserWorkspace.bounds(profileId, bounds, visible).catch(e => setError(clean(e)));
      });
    };
    const resize = new ResizeObserver(update), mutation = new MutationObserver(update);
    if (viewport.current) resize.observe(viewport.current);
    mutation.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['role', 'data-state', 'data-browser-obscured'] });
    window.addEventListener('resize', update); window.addEventListener('scroll', update, true); document.addEventListener('visibilitychange', update);
    update();
    return () => { cancelAnimationFrame(frame); resize.disconnect(); mutation.disconnect(); window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); document.removeEventListener('visibilitychange', update); void window.gravity.browserWorkspace.hide(); };
  }, [active, obscured, profileId, state.activeId]);
  async function command(action: WorkspaceCommand) {
    setError(''); setPending(true);
    try { const next = await window.gravity.browserWorkspace.command(profileId, action); if (next.profileId === profileId) setState(next); }
    catch (e) { setError(clean(e)); }
    finally { setPending(false); }
  }
  const open = (url: string) => command({ kind: 'open', url, ...(accountId ? { accountId } : {}) });
  return <section ref={workspace} className="browser-workspace" aria-label="浏览器工作区" hidden={!active}>
    <aside className="browser-conversation">
      <header className="browser-conversation-heading"><h2>网页助手</h2><p>在这里交代任务，AI 在右侧网页执行。你也可以直接操作网页。</p>{taskTitle && <p className="browser-task-context">关联任务：{taskTitle}</p>}</header>
      <form className="browser-composer" onSubmit={e => { e.preventDefault(); void command({ kind: 'run', goal, text, readOnly }); }}>
        <label htmlFor="browser-goal" className="browser-composer-label">让 AI 做什么？</label><textarea id="browser-goal" value={goal} onChange={e => setGoal(e.target.value)} placeholder="例如：阅读当前页面，整理主要内容，不修改页面。" maxLength={4000} rows={3} disabled={state.running} />
        <details><summary>需要填写的文字（可选）</summary><label htmlFor="browser-fill-text" className="sr-only">需要原样填写的文字</label><textarea id="browser-fill-text" value={text} onChange={e => setText(e.target.value)} placeholder="AI 只能填写这里提供的原文" maxLength={20000} rows={3} disabled={state.running} /></details>
        <div className="browser-composer-actions"><label><input type="checkbox" checked={readOnly} onChange={e => setReadOnly(e.target.checked)} disabled={state.running} />只查看，不填写或提交</label>
          {state.running ? <button type="button" className="browser-primary" onClick={() => void command({ kind: 'takeover' })}><Hand size={16} />暂停，我来操作</button>
            : <button type="submit" className="browser-primary" disabled={pending || !tab || !goal.trim()}><Send size={16} />{pending ? '正在开始…' : '开始任务'}</button>}
        </div>
      </form>
      <div className="browser-suggestions" aria-label="常用网页任务"><button type="button" disabled={!tab || state.running} onClick={() => setGoal('查看当前页面，说明页面内容和可进行的操作，不修改页面。')}>了解当前页面</button></div>
      {state.entries.length > 0 && <div className="browser-messages" ref={messages} aria-live="polite">
        {state.entries.map(entry => <div key={entry.id} className={`browser-message browser-message-${entry.role}`}><span>{entry.role === 'user' ? '你的任务' : '网页助手'}</span><p>{entry.text}</p></div>)}
      </div>}
      {state.running && <div className="browser-control-status" role="status"><span className="browser-status-dot running" />正在帮你查看网页…</div>}
      {error && <p className="browser-error" role="alert">{error}</p>}

    </aside>
    <div className="browser-surface">
      <div className="browser-tab-strip" role="tablist" aria-label="打开的网页">
        {state.tabs.map(item => <div className={`browser-tab ${item.id === state.activeId ? 'selected' : ''}`} key={item.id}>
          <button type="button" role="tab" aria-selected={item.id === state.activeId} title={item.title} onClick={() => void command({ kind: 'select', id: item.id })}><Globe size={14} /><span>{item.title}</span></button>
          <button type="button" aria-label={`关闭 ${item.title}`} onClick={() => void command({ kind: 'close', id: item.id })}><X size={13} /></button>
        </div>)}
        <button type="button" className="browser-icon" aria-label="打开新网页" disabled={state.tabs.length >= 6 || pending} onClick={() => void open(BROWSER_HOME_URL)}><Plus size={17} /></button>
      </div>
      <form className="browser-toolbar" onSubmit={e => { e.preventDefault(); if (addressComposing.current) return; const url = addressInput.current?.value.trim() ?? ''; if (url) void (tab ? command({ kind: 'navigate', url }) : open(url)); }}>
        <button type="button" className="browser-icon" aria-label="后退" disabled={!tab?.canGoBack} onClick={() => void command({ kind: 'back' })}><ArrowLeft size={17} /></button>
        <button type="button" className="browser-icon" aria-label="前进" disabled={!tab?.canGoForward} onClick={() => void command({ kind: 'forward' })}><ArrowRight size={17} /></button>
        <button type="button" className="browser-icon" aria-label="刷新网页" disabled={!tab} onClick={() => void command({ kind: 'reload' })}><RefreshCw size={16} className={tab?.loading ? 'browser-loading' : ''} /></button>
        <label htmlFor="workspace-address" className="sr-only">网站地址</label><input id="workspace-address" ref={addressInput} defaultValue="" type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" autoComplete="off" onFocus={() => { addressEditing.current = true; }} onBlur={() => { addressEditing.current = false; }} onCompositionStart={() => { addressComposing.current = true; }} onCompositionEnd={e => { addressComposing.current = false; setAddress(e.currentTarget.value); }} onChange={e => { if (!addressComposing.current) setAddress(e.target.value); }} onKeyDown={e => { if (e.key === 'Enter' && (e.nativeEvent.isComposing || addressComposing.current || e.keyCode === 229)) e.preventDefault(); }} placeholder="搜索或输入网址" spellCheck={false} /><button type="submit" disabled={!address.trim() || pending}>前往</button>
        <button type="button" onClick={() => void open(addressInput.current?.value ?? '')} disabled={!address.trim() || state.tabs.length >= 6 || pending} aria-label="在新标签打开地址"><Plus size={16} /></button>
      </form>
      <div className="browser-session-bar"><label>使用账号 <select aria-label="新网页使用的账号会话" value={accountId} onChange={e => setAccountId(e.target.value)}><option value="">默认浏览器</option>{accounts.filter(a => !a.autoDisabled).map(a => <option key={a.id} value={a.id}>{a.displayName}</option>)}</select></label>
        <div className="browser-zoom" role="group" aria-label="网页缩放">
          <button type="button" aria-label="缩小网页" disabled={!tab || pending || (tab.zoom ?? .8) <= .5} onClick={() => void command({ kind: 'zoom', factor: Math.max(.5, Math.round(((tab?.zoom ?? .8) - .1) * 100) / 100) })}><Minus size={14} /></button>
          <button type="button" title="恢复 100%" aria-label="恢复网页原始大小" disabled={!tab || pending} onClick={() => void command({ kind: 'zoom', factor: 1 })}>{Math.round((tab?.zoom ?? .8) * 100)}%</button>
          <button type="button" aria-label="放大网页" disabled={!tab || pending || (tab.zoom ?? .8) >= 1.5} onClick={() => void command({ kind: 'zoom', factor: Math.min(1.5, Math.round(((tab?.zoom ?? .8) + .1) * 100) / 100) })}><Plus size={14} /></button>
          <button type="button" disabled={!tab || pending || tab.loading} onClick={() => void command({ kind: 'zoom', factor: 'fit' })}>适应宽度</button>
        </div>
        <span>{state.running ? '正在处理 · 点击网页可暂停' : '由你操作'}{tab?.accountId ? ` · ${accounts.find(a => a.id === tab.accountId)?.displayName ?? '已选账号'}` : ''}</span></div>
      {tab?.error && <div className="browser-error" role="alert">{tab.error}</div>}
      <div ref={viewport} className="browser-viewport">
        {!tab && <div className="browser-empty"><Globe size={32} aria-hidden="true" /><h3>从一个网站开始</h3><p>登录后保留会话，下次继续使用。</p><div className="browser-shortcuts">{SITES.map(([label, url]) => <button key={label} type="button" disabled={pending} onClick={() => void open(url)}>{label}<ArrowRight size={15} /></button>)}</div></div>}
      </div>
    </div>
  </section>;
}
function clean(error: unknown) { return (error instanceof Error ? error.message : '操作未完成，请重试').replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
