import { useEffect, useState } from 'react';
import { CHANNEL_LABELS, OVERVIEW_LABELS, type MediaAccount, type OverviewKey } from '@gravity/core';
import { Button } from '@/components/ui/button';
import ChannelIcon from '@/components/layout/ChannelIcon';
import AccountTrendCard from '@/components/charts/AccountTrendCard';

export default function AccountOverviewPanel({ channel = 'all', selectedAccountId, onSelectedAccountChange, refreshKey = 0, onSaved }: { channel?: string; selectedAccountId?: string; onSelectedAccountChange?: (id: string) => void; refreshKey?: number; onSaved?: () => void } = {}) {
  const [accounts, setAccounts] = useState<MediaAccount[]>([]);
  const [internalId, setInternalId] = useState('');
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  const id = selectedAccountId ?? internalId;
  const chooseAccount = onSelectedAccountChange ?? setInternalId;
  async function load() {
    const rows = (await window.gravity.accounts.list() as MediaAccount[]).filter(a => (channel === 'all' || a.channel === channel) && !a.autoDisabled);
    setAccounts(rows);
    if (selectedAccountId === undefined) setInternalId(old => rows.some(a => a.id === old) ? old : channel === 'all' ? '' : rows[0]?.id ?? '');
  }
  useEffect(() => { void load().catch(e => setError(String(e))); }, [channel, refreshKey]);
  const account = accounts.find(a => a.id === id);
  const scope = account ? [account] : accounts;
  async function read() {
    setBusy(true); setError('');
    const failures: string[] = []; let saved = 0;
    try {
      for (const current of scope) {
        setMessage(`正在读取 ${CHANNEL_LABELS[current.channel]} · ${current.displayName}…`);
        try { const result = await window.gravity.accounts.refreshStats(current.id); if (!result.ok) throw Error(result.error ?? '读取失败'); saved++; }
        catch (e) { failures.push(`${current.displayName}：${e instanceof Error ? e.message : String(e)}`); }
      }
      await load(); onSaved?.(); setMessage(`已更新 ${saved}/${scope.length} 个账号`); setError(failures.join('；'));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  const totals = ([['粉丝合计', 'followerCount'], ['关注合计', 'followingCount'], ['作品合计', 'noteCount'], ['累计获赞', 'totalLikes']] as const).map(([label, key]) => {
    const values = scope.map(a => a[key]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    return { label, value: values.length ? `${values.reduce((a, b) => a + b, 0).toLocaleString('zh-CN')}${values.length < scope.length ? '+' : ''}` : '—', known: values.length };
  });
  return <section className="gravity-section-stack">
    <div className="gravity-account-overview-header"><div><h2>{account ? `${account.displayName} · 账号总体数据` : channel === 'all' ? '全部账号 · 数据总和' : `${CHANNEL_LABELS[channel as keyof typeof CHANNEL_LABELS]} · 账号数据总和`}</h2><p>汇总当前范围内 {scope.length} 个账号最新保存的累计数据；粉丝为账号粉丝数之和，未跨平台去重。</p></div><Button disabled={busy || !scope.length} onClick={() => void read()}>{busy ? '读取中…' : account ? '读取账号总体数据' : '读取全部账号数据'}</Button></div>
    {selectedAccountId === undefined && <select className="gravity-channel-choice" data-channel={accounts.find(a => a.id === id)?.channel} aria-label="总体数据账号" value={id} onChange={e => chooseAccount(e.target.value)}><option value="">全部账号</option>{accounts.map(a => <option data-channel={a.channel} key={a.id} value={a.id}>{a.displayName}</option>)}</select>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}{message && <p role="status" className="text-sm">{message}</p>}
    <div className="gravity-account-total-grid">{totals.map(item => <div key={item.label}><span>{item.label}</span><strong>{item.value}</strong><small>已读取 {item.known}/{scope.length} 个账号</small></div>)}</div>
    <p className="text-sm text-muted-foreground">“+”表示部分账号缺少该指标；未提供的数据不计作 0。获赞与收藏合计不混入累计获赞。</p>
    <div className="gravity-insight-table-wrap"><table><thead><tr><th>账号</th><th>粉丝</th><th>关注</th><th>作品</th><th>累计获赞</th><th>最近采集</th></tr></thead><tbody>{scope.map(a => <tr key={a.id}><td><ChannelIcon channel={a.channel} size={25}/>{a.displayName}<small>{CHANNEL_LABELS[a.channel]}</small></td><td>{a.followerCount ?? '—'}</td><td>{a.followingCount ?? '—'}</td><td>{a.noteCount ?? '—'}</td><td>{a.totalLikes ?? '—'}</td><td>{a.lastStatsSyncAt ? new Date(a.lastStatsSyncAt).toLocaleString('zh-CN') : '尚未采集'}</td></tr>)}{!scope.length && <tr><td colSpan={6}>当前范围暂无已启用账号。</td></tr>}</tbody></table></div>
    {account && <AccountTrendCard refreshKey={account.lastStatsSyncAt ?? 0} accountId={account.id} accountName={account.displayName}/>}
    {scope.filter(a => a.creatorOverview).map(a => { const snapshot = a.creatorOverview; return <section key={a.id} className="gravity-account-period"><h3>{a.displayName} · {CHANNEL_LABELS[a.channel]}周期统计</h3>{snapshot ? <><p>统计周期：{snapshot.period.start} 至 {snapshot.period.end} · 采集于 {new Date(snapshot.capturedAt).toLocaleString('zh-CN')}</p><div className="gravity-account-period-grid">{(Object.keys(OVERVIEW_LABELS) as OverviewKey[]).map(key => <div key={key}><span>{OVERVIEW_LABELS[key]}</span><strong>{snapshot.metrics[key].value === null ? '—' : snapshot.metrics[key].rawText}</strong></div>)}</div><p>获赞与收藏合计：{snapshot.combinedLikesFavorites.rawText || '—'}</p></> : <p>{a.lastStatsSyncAt ? '已保存主页累计数据，尚无可用的周期统计。' : '尚未采集此账号数据。'}</p>}</section>; })}
    {scope.some(a => !a.creatorOverview) && <div className="gravity-period-status" role="status"><strong>周期数据尚未获取</strong><p>{scope.filter(a => !a.creatorOverview).map(a => `${CHANNEL_LABELS[a.channel]} · ${a.displayName}`).join('、')}</p><p>上方展示已保存的账号累计数据。周期统计需要后台提供明确起止日期和对应指标，不能从累计值推算。</p></div>}
    <p className="text-sm text-muted-foreground">各平台周期可能不同，周期统计分别展示；点击率、完播率不直接相加。以上账号数据与作品累计指标独立统计。</p>
  </section>;
}
