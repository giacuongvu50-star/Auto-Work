import { GROWTH_ANALYSIS_VERSION, growthPerformance, growthPerformanceEvidence } from '@gravity/core';
import { createHash } from 'node:crypto';
import { analyzeGrowthLearning, assessGrowthExperiment, detectGrowthSignals, readGrowthAssets, scopedGrowthWorks, CHANNEL_SELECTABLE_FORMATS, type GrowthAdoption, type GrowthEvidence, type GrowthExperiment, type GrowthInsight, type GrowthLearningState, type Plan, type PlanTask } from '@gravity/core';
import { getActiveProfile, getActiveProfileId, getLatestStrategy, getActivePlanBundle, getPlanTask, listAssets, addAsset, listPublishOverview, listMediaAccounts, listMetricEntries, listContents, listComments, saveSinglePlannedTask } from '../../repo';
import { getSetting, setSetting } from '../../storage';
import { chatMemoryContext } from '../../chat/memory/chatMemory';
import { assertSessionWork, runSessionWork } from '../../sessionWork';
import { currentProvider, hasRealProvider, NO_PROVIDER_MSG } from '../../llmProvider';
import { trackGeneration } from '../../media/usage/generationActivity';
import { emitToRenderer } from '../../events';
import { readCommentsViaExtension } from '../../collection/commentCollector';
import type { CommentReadResult } from '../../../../../../packages/core/src/collection/comments/comment-collection';
import { growthObservation } from '../../../../../../packages/core/src/analytics/growth/growth-learning';

const HOUR = 3_600_000;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,32);
const changed = () => emitToRenderer('growth-learning:changed', {});
interface Saved { enabled: boolean; revision: number; nextAt: number; checkedAt?: number; message: string; error?: string; attempts: Record<string, number> }
const settingKey = () => `growth-learning:${hash(chatMemoryContext())}`;
function saved(): Saved {
  let value: Partial<Saved> = {}; try { value = JSON.parse(getSetting(settingKey()) ?? '{}') ?? {}; } catch { /* recover settings */ }
  return { enabled: value.enabled !== false, revision: value.revision ?? 0, nextAt: value.nextAt ?? 0, checkedAt: value.checkedAt, message: value.message ?? '作品有了数据后，会寻找值得继续验证的方向。', error: value.error, attempts: value.attempts ?? {} };
}
function write(value: Saved) { setSetting(settingKey(), JSON.stringify(value)); changed(); }
let timer: ReturnType<typeof setInterval> | undefined, runningKey: string | undefined, stopped = false;
const adoptionLocks = new Set<string>();

async function context(profileId: string) {
  const session = chatMemoryContext();
  const check = () => { assertSessionWork(); if (session !== chatMemoryContext() || profileId !== getActiveProfileId()) throw Error('工作空间已变化，请返回原空间重试'); };
  check(); const profile = await getActiveProfile(); check();
  if (!profile || profile.id !== profileId) throw Error('请先选择工作空间');
  const [assets, rawWorks, accounts] = await Promise.all([listAssets(), listPublishOverview(), listMediaAccounts()]); check();
  const works = scopedGrowthWorks(rawWorks, profileId).filter(w => accounts.some(a => a.id === w.record.accountId && a.profileId === profileId && a.channel === w.record.channel && !a.autoDisabled));
  const insights = readGrowthAssets<GrowthInsight>(assets, profileId, 'growth-insight').filter(i => i.signal && Array.isArray(i.sources) && Array.isArray(i.ideas) && Array.isArray(i.hypotheses));
  const experiments = readGrowthAssets<GrowthExperiment>(assets, profileId, 'growth-experiment').filter(e => e.benchmark && typeof e.taskId === 'string');
  const followups = await Promise.all(experiments.map(async experiment => {
    const records = works.filter(w => w.record.taskId === experiment.taskId);
    const histories = Object.fromEntries(await Promise.all(records.map(async w => [w.record.id, await listMetricEntries(w.record.id)])));
    const task = await getPlanTask(experiment.taskId); check();
    return assessGrowthExperiment(experiment, works, histories, task ?? undefined);
  })); check();
  return { profile, assets, works, accounts, insights, experiments, followups, check };
}
export async function readGrowthLearning(profileId: string): Promise<GrowthLearningState> {
  const c = await context(profileId), s = saved(), seen = new Set<string>();
  const insights = c.insights.filter(i => c.works.some(w => w.record.id === i.recordId) && !seen.has(i.recordId) && !!seen.add(i.recordId));
  return { profileId, enabled: s.enabled, running: runningKey === settingKey(), message: s.message, error: s.error, checkedAt: s.checkedAt, insights, followups: c.followups };
}
export async function controlGrowthLearning(profileId: string, command: 'refresh' | 'pause' | 'resume') {
  if (!['refresh','pause','resume'].includes(command)) throw Error('操作无效');
  const c = await context(profileId); c.check(); const s = saved(); s.revision++;
  s.enabled = command !== 'pause'; s.nextAt = 0; s.error = undefined;
  s.message = s.enabled ? '准备检查已保存的作品数据…' : '已暂停自动复盘，已保存的复盘和任务会保留。';
  if (command === 'refresh') s.attempts = {};
  write(s); if (s.enabled) void tickGrowthLearning();
}

/** One work per pass. Only saved metrics can trigger a review; comments are read with the existing ownership check. */
export async function tickGrowthLearning(requestedRecordId?: string) {
  if (runningKey || stopped) { if (requestedRecordId) throw Error('复盘正在运行或已停止，请稍后重试'); return; }
  const key = settingKey(); runningKey = key;
  try { await runSessionWork(async () => {
    const profileId = getActiveProfileId(); if (!profileId) return;
    const s = saved(); if (!requestedRecordId && (!s.enabled || s.nextAt > Date.now())) return;
    const check = () => { assertSessionWork(); if (stopped || key !== settingKey() || profileId !== getActiveProfileId() || saved().revision !== s.revision) throw Error('复盘已暂停或工作空间已切换'); };
    try {
      const c = await context(profileId); check();
      s.message = '正在检查已保存的作品指标与后续表现…'; write(s);
      let candidates = detectGrowthSignals(c.works, profileId).filter(s => !s.url.startsWith("https://example.invalid/gravity-demo/"));
      if (requestedRecordId) {
        const item = c.works.find(w=>w.record.id===requestedRecordId);
        const observation = item ? growthObservation(item,undefined,Date.now(),true,true) : null;
        if (!item || !observation) throw Error('请先在数据中心保存这条作品近期的精确阅读／播放数据，再进行复盘');
        candidates = [candidates.find(s=>s.recordId===requestedRecordId) ?? {...observation,accountId:item.record.accountId!,channel:item.record.channel,format:item.task?.format,publishedAt:item.record.publishedAt,kind:'early'}];
      }
      // A source with new follow-up evidence remains reviewable after its original metrics become old.
      for (const old of c.insights) if (!requestedRecordId && !candidates.some(x => x.recordId === old.recordId) && c.works.some(w => w.record.id === old.recordId) && c.followups.some(f => f.experiment.sourceRecordId === old.recordId && f.status === 'comparable')) candidates.push(old.signal);
      let processed = false;
      for (const signal of candidates) {
        const old = c.insights.find(i => i.recordId === signal.recordId);
        if (!requestedRecordId && (old?.analysisVersion === GROWTH_ANALYSIS_VERSION && Date.now() - old.createdAt < 6 * HOUR || (s.attempts[signal.recordId] ?? 0) > Date.now())) continue;
        const item = c.works.find(w => w.record.id === signal.recordId)!;
        const history = await listMetricEntries(signal.recordId); check();
        const performance = growthPerformance(signal,c.works,history,profileId);
        const sources: GrowthEvidence[] = [{id:'metrics',kind:'metrics',title:'播放／阅读与同类作品对照',text:`这条累计 ${signal.views} 次播放或阅读，发布约 ${Math.round(signal.ageHours)} 小时。${signal.baseline ? `同账号、同形式、相近发布时长的 ${signal.baseline.peers.length} 条作品中位数为 ${signal.baseline.median}。${performance.multiple ? `这条是对照中位数的 ${performance.multiple.toFixed(2)} 倍。` : ''}` : '同条件作品不足三条，尚不能判断是否比平时更高。'}这是不同作品的累计表现比较，不是这条作品前后流量的增长倍数。`,url:signal.url,capturedAt:signal.capturedAt},...growthPerformanceEvidence(performance,signal)];
        const notices = ['指标来自数据中心已保存的快照，不代表实时数据；原因是待验证解释。'];
        if (requestedRecordId) notices.push('用户主动复盘这条作品；不代表达到高播放或表现突出门槛。小样本仅用于提出下一次验证，不推断成功原因。');
        if (signal.kind === 'early') notices.push('同账号、同形式、相近发布时长的对照不足三条，仅作为观察候选。');
        const contents = await listContents(); check();
        const content = contents.find(v => v.taskId === item.record.taskId && (!v.profileId || v.profileId === profileId) && v.variants.some(x => x.id === item.record.variantId)); check();
        const variant = content?.variants.find(v => v.id === item.record.variantId);
        if (variant) sources.push({ id: 'content', kind: 'content', contentRole:'published-copy', title: '发布记录关联的已保存文案（未分析实际成片）', text: `${variant.title}\n${variant.body}\n${variant.mediaPlan?.join('\n') ?? ''}`.slice(0,16000), capturedAt: content!.createdAt });
        else if (item.task) sources.push({ id: 'content', kind: 'content', contentRole:'task-intent', title: '任务选题意图（不是实际成片证据）', text: `${item.task.topic}\n${item.task.angle ?? ''}`.slice(0,3000), capturedAt: item.record.publishedAt });
        for (const peer of (signal.baseline?.peers??[]).slice(0,3)) {
          const peerWork=c.works.find(w=>w.record.id===peer.recordId);
          const peerContent=contents.find(v=>v.taskId===peerWork?.record.taskId&&(!v.profileId||v.profileId===profileId)&&v.variants.some(x=>x.id===peerWork?.record.variantId));
          const peerVariant=peerContent?.variants.find(v=>v.id===peerWork?.record.variantId);
          if(peerVariant)sources.push({id:`peer_copy_${sources.length}`,kind:'content',contentRole:'peer-copy',title:`对照作品的已保存文案：${peer.title}（不是成片分析）`,text:`发布约${Math.round(peer.ageHours)}小时，累计${peer.views}次播放或阅读。\n${peerVariant.title}\n${peerVariant.body}`.slice(0,3000),url:peer.url,capturedAt:peer.capturedAt});
        }
        notices.push('本次未读取实际视频画面、完播率或流量来源，不能据此确定推荐机制。');
        const topicAssets = c.assets.filter(a => !a.deletedAt && a.profileId === profileId && a.taskId === item.record.taskId && a.createdAt <= signal.capturedAt && a.tags.some(t => ['topic-discovery-evidence','creative-hot-selection'].includes(t))).slice(0,2);
        for (const a of topicAssets) sources.push({id:`topic_${sources.length}`,kind:'topic',title:a.title,text:(a.body ?? '').slice(0,8000),capturedAt:a.createdAt});
        if (!topicAssets.length) notices.push('没有与原作品关联的话题热度证据，暂不能判断是否受热点带动。');
        const batches = c.assets.filter(a => !a.deletedAt && a.profileId === profileId && a.tags.includes('account-comment-batch')).sort((a,b) => b.createdAt-a.createdAt);
        let snapshot: CommentReadResult | undefined;
        for (const a of batches) { try { const b = JSON.parse(a.body ?? '{}'); if (b.recordId === signal.recordId && b.accountId === signal.accountId && b.url === signal.url && Array.isArray(b.snapshot?.items)) { snapshot = b.snapshot; break; } } catch { /* skip malformed evidence */ } }
        if ((!snapshot || Date.now()-snapshot.capturedAt > 6*HOUR) && ['xiaohongshu','douyin','zhihu','bilibili'].includes(signal.channel)) {
          try {
            const account = c.accounts.find(a => a.id === signal.accountId)!;
            const scopeCheck = async () => { check(); const fresh = await context(profileId); check(); const a = fresh.accounts.find(a => a.id === account.id); if (!a || a.autoDisabled || a.profileUrl !== account.profileUrl || !fresh.works.some(w => w.record.id === signal.recordId && w.record.url === signal.url && w.record.accountId === signal.accountId)) throw Error('账号或作品归属已变化'); };
            snapshot = await readCommentsViaExtension({profileId,record:item.record,account,check:scopeCheck}); check();
            await addAsset({id:`growth_comments_${hash([profileId,signal.recordId,snapshot.capturedAt])}`,profileId,kind:'real',type:'text',title:'作品复盘的评论快照',body:JSON.stringify({recordId:signal.recordId,accountId:signal.accountId,url:signal.url,snapshot}),tags:['account-comment-batch'],createdAt:snapshot.capturedAt}); check();
          } catch (error) { check(); notices.push(`评论刷新未完成：${error instanceof Error ? error.message.slice(0,200) : '稍后重试'}。${snapshot ? '使用此前已保存评论。' : '本次不会推测评论内容。'}`); }
        }
        if (snapshot) {
          for (const comment of snapshot.items.slice(0,30)) sources.push({id:`comment_${sources.length}`,kind:'comment',title:`读者评论 · ${comment.author || '读者'}`,text:comment.text.slice(0,1000),url:signal.url,capturedAt:snapshot.capturedAt});
          notices.push(`仅分析读到的 ${Math.min(30,snapshot.items.length)} 条评论，不代表全部观众。`);
        } else {
          const comments = await listComments(signal.recordId); check();
          for (const comment of comments.slice(0,30)) sources.push({id:`comment_${sources.length}`,kind:'comment',title:`${comment.source==='manual'?'手动记录':'已保存'}评论 · ${comment.authorName}`,text:comment.content.slice(0,1000),url:signal.url,capturedAt:comment.createdAt});
          if (!comments.length) notices.push('尚无可用评论，本次只依据指标与已有内容资料。');
        }
        const followups = c.followups.filter(f => f.experiment.sourceRecordId === signal.recordId);
        if (followups.length) sources.push({id:'followups',kind:'followup',title:'延伸作品的表现（按原假设分别比较）',text:JSON.stringify(followups).slice(0,20000),capturedAt:Math.max(...followups.map(f=>f.observation?.capturedAt??f.experiment.createdAt))});
        const inputKey = hash([GROWTH_ANALYSIS_VERSION,signal,sources,c.profile]);
        if (old?.inputKey === inputKey) continue;
        if (!hasRealProvider()) throw Error(NO_PROVIDER_MSG);
        s.attempts[signal.recordId] = Date.now()+HOUR; write(s);
        const analysis = await trackGeneration(() => analyzeGrowthLearning(currentProvider(),{signal,sources,notices,profile:c.profile}))(); check();
        const fresh = await context(profileId); check();
        if (!fresh.works.some(w => w.record.id === signal.recordId && w.record.accountId === signal.accountId && w.record.url === signal.url && w.record.publishedAt === signal.publishedAt)) throw Error('原作品归属已变化，未保存本次复盘');
        const insight: GrowthInsight = {id:`growth_insight_${hash([profileId,signal.recordId,inputKey])}`,profileId,recordId:signal.recordId,createdAt:Date.now(),inputKey,signal,sources,notices,...analysis,analysisVersion:GROWTH_ANALYSIS_VERSION,performance};
        await addAsset({id:insight.id,profileId,kind:'generated',type:'text',title:`作品复盘 · ${signal.title}`,body:JSON.stringify(insight),tags:['growth-insight'],createdAt:insight.createdAt}); check();
        delete s.attempts[signal.recordId];
        s.message = `已复盘「${signal.title}」，可选择延伸选题继续验证。`; processed = true; break;
      }
      check(); s.checkedAt = Date.now(); s.nextAt = Date.now()+5*60_000; s.error = undefined;
      if (!processed) s.message = candidates.length ? '已检查现有数据；有新证据后会更新复盘，同一作品至少间隔六小时。' : '暂未发现满足观察条件的作品。先在数据中心读取作品指标。';
      write(s);
    } catch (error) {
      try { check(); s.error = error instanceof Error ? error.message.slice(0,400) : '复盘暂未完成'; s.message = '本次复盘未完成，已保存的结果仍可查看。'; s.nextAt = Date.now()+HOUR; write(s); } catch { /* old session cannot write */ }
    }
  }); } finally { runningKey = undefined; changed(); }
}

export async function adoptGrowthIdea(input: GrowthAdoption): Promise<{taskId:string}> {
  if (!input || typeof input.profileId !== 'string' || typeof input.topic !== 'string' || !input.topic.trim() || input.topic.length > 200 || !/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !Number.isFinite(Date.parse(input.date)) || new Date(input.date).toISOString().slice(0,10) !== input.date) throw Error('请填写200字以内的选题及有效日期');
  const lock = `${chatMemoryContext()}:${input.profileId}`; if (adoptionLocks.has(lock)) throw Error('正在安排，请稍候'); adoptionLocks.add(lock);
  try { return await runSessionWork(async () => {
    const c = await context(input.profileId), insight = c.insights.find(i => i.id === input.insightId), idea = insight?.ideas.find(i => i.id === input.ideaId);
    if (!insight || !idea || !c.works.some(w => w.record.id === insight.recordId && w.record.accountId === insight.signal.accountId && w.record.url === insight.signal.url && w.record.channel === insight.signal.channel && w.record.publishedAt === insight.signal.publishedAt)) throw Error('复盘或原作品已变化，请重新读取');
    if (!CHANNEL_SELECTABLE_FORMATS[insight.signal.channel]?.includes(input.format)) throw Error('该渠道不支持这种内容形式');
    const key = hash([input.profileId,insight.id,idea.id]), taskId = `growth_task_${key}`, id = `growth_experiment_${key}`;
    const existing = await getPlanTask(taskId); c.check();
    const request = {...input,topic:input.topic.trim()};
    const marker = c.assets.find(a=>a.id===`growth_request_${key}`);
    if (marker && marker.body !== JSON.stringify(request)) throw Error('这个选题已确认过不同安排，请先查看原任务');
    if (existing) return {taskId};
    const previous = c.experiments.find(e=>e.id===id);
    if (previous && c.assets.some(a=>a.id===`growth_done_${key}`)) throw Error('这条延伸任务已被删除，不会自动恢复');
    const [bundle,strategy] = await Promise.all([getActivePlanBundle(),getLatestStrategy(input.profileId)]); c.check();
    if (!strategy?.confirmedAt) throw Error('请先确认定位与方向，再安排延伸任务');
    const plan:Plan = bundle?.plan ?? {id:`growth_plan_${key}`,profileId:input.profileId,strategyId:strategy.id,startDate:input.date,days:1,rationale:'用户确认的作品延伸试验',createdAt:Date.now()};
    const task:PlanTask = {id:taskId,profileId:input.profileId,planId:plan.id,date:input.date,channel:insight.signal.channel,format:input.format,topic:request.topic,angle:`开头：${idea.hook}\n保留：${idea.keep}\n这次改变：${idea.change}`,goal:`验证：${insight.hypotheses.find(h=>h.id===idea.hypothesisId)?.title ?? '作品方向'}`,status:'todo'};
    const experiment:GrowthExperiment = {id,profileId:input.profileId,insightId:insight.id,ideaId:idea.id,hypothesisId:idea.hypothesisId,taskId,sourceRecordId:insight.recordId,createdAt:Date.now(),topic:task.topic,date:task.date,format:task.format,keep:idea.keep,change:idea.change,benchmark:insight.signal,measurement:{metric:'views',windowHours:insight.signal.ageHours,traffic:'unknown',sourceIds:insight.hypotheses.find(h=>h.id===idea.hypothesisId)?.evidenceIds??[],nextCheck:insight.diagnosis?.nextCheck??'在相近发布时长读取同账号同形式的播放／阅读数据；仅做表现对照。'}};
    const records = [
      {id:`growth_request_${key}`,title:'用户确认的延伸安排',body:JSON.stringify(request),tags:['growth-adoption-request']},
      {id,title:'延伸任务与原作品的关联',body:JSON.stringify(experiment),tags:['growth-experiment']},
      {id:`growth_evidence_${key}`,title:'延伸任务的依据与制作要求',body:JSON.stringify({idea,hypothesis:insight.hypotheses.find(h=>h.id===idea.hypothesisId),sources:insight.sources,notices:insight.notices}),tags:['growth-task-evidence','account-task-inspiration']},
    ];
    for (const record of records) { c.check(); if (!c.assets.some(a=>a.id===record.id)) await addAsset({...record,profileId:input.profileId,taskId,kind:'real',type:'text',createdAt:experiment.createdAt}); c.check(); }
    await saveSinglePlannedTask(plan,task); c.check();
    await addAsset({id:`growth_done_${key}`,profileId:input.profileId,taskId,kind:'real',type:'text',title:'延伸任务已安排',body:taskId,tags:['growth-adoption-done'],createdAt:Date.now()}); c.check();
    emitToRenderer('plan:event',{type:'changed'}); changed(); return {taskId};
  }); } finally { adoptionLocks.delete(lock); }
}
export function startGrowthLearning() { stopped = false; if (timer) return; timer = setInterval(()=>void tickGrowthLearning(),60_000); timer.unref?.(); void tickGrowthLearning(); }
export function stopGrowthLearning() { stopped = true; if (timer) clearInterval(timer); timer = undefined; }
