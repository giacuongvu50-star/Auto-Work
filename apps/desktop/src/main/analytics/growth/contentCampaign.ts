import { createHash } from 'node:crypto';
import { CHANNEL_SELECTABLE_FORMATS, CREATIVE_INTENT_TAG, type Channel, type ContentFormat, type PlanTask, type PublishJob, type PublishRecord } from '@gravity/core';
import { getActivePlanBundle, getActiveProfileId, getPlanTask, getContent, listAssets, addAsset, listPublishJobs, listPublishOverview, listMediaAccounts, saveSinglePlannedTask } from '../../repo';
import { chatMemoryContext } from '../../chat/memory/chatMemory';
import { assertSessionWork, runSessionWork } from '../../sessionWork';
import { generateContentForTask } from '../../agent/service';
import { readCommentsViaExtension } from '../../collection/commentCollector';
import { matchingCommentAccount } from '../../accounts/automation/accountAutomation';
import { secureHandle } from '../../ipcSecurity';
import { emitToRenderer } from '../../events';
import { readGrowthLearning, tickGrowthLearning } from './growthLearning';
import type { CommentReadResult } from '../../../../../../packages/core/src/collection/comments/comment-collection';

export interface CampaignTarget { channel: Channel; format: ContentFormat; date: string }
export interface CampaignRow { task: PlanTask; jobs: PublishJob[]; records: PublishRecord[]; error?: string; comments?: CommentReadResult }
export interface CampaignState { rootTaskId: string; rows: CampaignRow[] }
const locks = new Set<string>();
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0,32);
async function context(taskId: string) {
  const profileId = getActiveProfileId(), session = chatMemoryContext();
  const check = () => { assertSessionWork(); if (!profileId || profileId !== getActiveProfileId() || session !== chatMemoryContext()) throw Error('工作空间或登录已变化'); };
  check(); const task = await getPlanTask(taskId); check();
  const bundle = await getActivePlanBundle(); check();
  if (!task || !bundle || task.planId !== bundle.plan.id || bundle.plan.profileId !== profileId || task.profileId && task.profileId !== profileId) throw Error('请打开当前工作空间计划内的任务');
  const assets = (await listAssets()).filter(a => !a.deletedAt && a.profileId === profileId); check();
  const marker = assets.find(a => a.taskId === taskId && a.tags.includes('content-campaign-member'));
  let rootTaskId = taskId;
  if (marker) { try { const value = JSON.parse(marker.body ?? '{}'); if (typeof value.rootTaskId === 'string') rootTaskId = value.rootTaskId; } catch { throw Error('跨渠道关联记录损坏'); } }
  const root = rootTaskId === taskId ? task : await getPlanTask(rootTaskId); check();
  if (!root || root.planId !== task.planId || root.profileId && root.profileId !== profileId) throw Error('原始主题任务已移除');
  return { profileId: profileId!, task, root, bundle, assets, check };
}
export async function readCampaign(taskId: string): Promise<CampaignState> {
  const c = await context(taskId);
  const ids = new Set([c.root.id]);
  for (const asset of c.assets.filter(a => a.tags.includes('content-campaign-member'))) {
    try { const marker = JSON.parse(asset.body ?? '{}'); if (marker.rootTaskId === c.root.id && asset.taskId) ids.add(asset.taskId); } catch { /* malformed metadata is not a task */ }
  }
  const jobs = await listPublishJobs(); c.check();
  const works = await listPublishOverview(); c.check();
  const rows: CampaignRow[] = [];
  for (const id of ids) {
    const task = await getPlanTask(id); c.check();
    if (!task || task.planId !== c.root.planId || task.profileId && task.profileId !== c.profileId) continue;
    const records = works.filter(w => w.record.taskId === id && !w.record.deletedAt && (!w.record.profileId || w.record.profileId === c.profileId)).map(w => w.record);
    const error = c.assets.filter(a => a.taskId === id && a.tags.includes('content-campaign-error')).sort((a,b) => b.createdAt-a.createdAt)[0]?.body;
    let comments: CommentReadResult | undefined;
    for (const a of c.assets.filter(a => a.tags.includes('account-comment-batch')).sort((a,b) => b.createdAt-a.createdAt)) {
      try { const value = JSON.parse(a.body ?? '{}'); if (records.some(r => r.id === value.recordId && r.url === value.url && r.accountId === value.accountId) && Array.isArray(value.snapshot?.items)) { comments = value.snapshot; break; } } catch { /* ignore invalid snapshots */ }
    }
    rows.push({ task, jobs: jobs.filter(j => j.profileId === c.profileId && j.taskId === id).sort((a,b) => b.createdAt-a.createdAt), records, error: task.status === 'todo' ? error : undefined, comments });
  }
  return { rootTaskId: c.root.id, rows };
}
export function validateCampaignTargets(raw: unknown): CampaignTarget[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 4) throw Error('请选择一至四个渠道');
  const seen = new Set<string>();
  return raw.map(t => {
    if (!t || !['xiaohongshu','douyin','zhihu','bilibili'].includes(t.channel) || seen.has(t.channel) || !CHANNEL_SELECTABLE_FORMATS[t.channel as Channel]?.includes(t.format) || typeof t.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(t.date) || Number.isNaN(Date.parse(t.date)) || new Date(t.date).toISOString().slice(0,10) !== t.date) throw Error('渠道、内容形式或日期无效');
    seen.add(t.channel); return { channel: t.channel, format: t.format, date: t.date };
  });
}
export async function prepareCampaign(taskId: string, raw: unknown) {
  const targets = validateCampaignTargets(raw), c = await context(taskId);
  if (locks.has(c.root.id)) throw Error('这个主题正在安排，请稍候');
  locks.add(c.root.id);
  try {
    const source = c.root.contentId ? await getContent(c.root.contentId) : null; c.check();
    for (const target of targets) {
      if (target.channel === c.root.channel) continue;
      const id = `campaign_task_${hash([c.profileId,c.root.id,target.channel])}`;
      const existing = await getPlanTask(id); c.check();
      if (existing) continue;
      const task: PlanTask = { id, profileId: c.profileId, planId: c.root.planId, topic: c.root.topic, goal: c.root.goal, angle: c.root.angle, status: 'todo', ...target };
      const brief = ['围绕共同主题，为当前渠道独立创作标题、开头、正文结构和行动建议；共用事实与素材，不机械缩写其他平台稿件。', `主题：${task.topic}\n目标：${task.goal}\n切入角度：${task.angle ?? ''}`, source ? '原渠道稿件仅作主题背景，不能当成已核实事实：\n'+JSON.stringify(source.variants.map(v=>({title:v.title,body:v.body}))).slice(0,16000) : '没有原稿，请依据当前档案与已保存真实素材创作。'].join('\n');
      const markerId = `campaign_member_${hash([c.profileId,id])}`;
      // Deterministic IDs allow a partial failure to resume without recreating completed channels.
      if (!c.assets.some(a=>a.id===markerId)) await addAsset({id:markerId,profileId:c.profileId,taskId:id,kind:'real',type:'text',title:'共同主题与渠道关联',body:JSON.stringify({rootTaskId:c.root.id}),tags:['content-campaign-member'],createdAt:Date.now()}); c.check();
      const briefId = `campaign_brief_${hash([c.profileId,id])}`;
      if (!c.assets.some(a=>a.id===briefId)) await addAsset({id:briefId,profileId:c.profileId,taskId:id,kind:'real',type:'text',title:'当前渠道的创作简报',body:brief,tags:[CREATIVE_INTENT_TAG],createdAt:Date.now()}); c.check();
      // Reuse explicitly referenced source material, not another platform's finished media.
      const materials = c.assets.filter(a => a.kind === 'real' && (source?.usedAssetIds?.includes(a.id) || a.taskId === c.root.id && a.source === 'reference'));
      for (const material of materials) {
        const materialId = `campaign_material_${hash([c.profileId,id,material.id])}`;
        if (!c.assets.some(a=>a.id===materialId)) await addAsset({...material,id:materialId,taskId:id,channel:target.channel,tags:[...material.tags,`campaign-source:${material.id}`],createdAt:Date.now()});
        c.check();
      }
      await saveSinglePlannedTask(c.bundle.plan,task); c.check();
    }
    emitToRenderer('plan:event',{type:'changed'});
    return readCampaign(c.root.id);
  } finally { locks.delete(c.root.id); }
}
export async function generateCampaignDraft(taskId: string) {
  const c = await context(taskId);
  if (c.task.contentId || !['todo','failed'].includes(c.task.status)) throw Error('已有稿件或任务正在处理，请进入该渠道审核或修改');
  const result = await generateContentForTask(taskId); c.check();
  if (!result.ok) {
    await addAsset({id:`campaign_error_${hash([taskId,Date.now()])}`,profileId:c.profileId,taskId,kind:'real',type:'text',title:'当前渠道制作未完成',body:result.error ?? '生成未完成',tags:['content-campaign-error'],createdAt:Date.now()}); c.check();
  }
  emitToRenderer('plan:event',{type:'changed'}); return result;
}
export async function refreshCampaignComments(taskId: string, recordId: string) {
  const c = await context(taskId), works = await listPublishOverview(); c.check();
  const record = works.find(w => w.record.id === recordId && w.record.taskId === taskId && !w.record.deletedAt && (!w.record.profileId || w.record.profileId === c.profileId))?.record;
  if (!record) throw Error('请选择当前任务的已发布作品');
  const account = matchingCommentAccount(record,await listMediaAccounts(),c.profileId); c.check();
  const check = async () => { c.check(); const rows = await listPublishOverview(), accounts = await listMediaAccounts(); c.check(); if (!rows.some(w=>w.record.id===recordId&&!w.record.deletedAt&&w.record.taskId===taskId&&w.record.accountId===record.accountId&&w.record.url===record.url) || !accounts.some(a=>a.id===account.id&&a.profileId===c.profileId&&!a.autoDisabled&&a.profileUrl===account.profileUrl)) throw Error('账号或作品已变化'); };
  const snapshot = await readCommentsViaExtension({profileId:c.profileId,account,record,check}); await check();
  await addAsset({id:`campaign_comments_${hash([c.profileId,recordId,snapshot.capturedAt])}`,profileId:c.profileId,taskId,kind:'real',type:'text',title:'作品评论原话',body:JSON.stringify({recordId,accountId:account.id,url:record.url,snapshot}),tags:['account-comment-batch'],createdAt:snapshot.capturedAt}); c.check();
  emitToRenderer('growth-learning:changed',{}); return snapshot;
}
export function registerContentCampaignIpc() {
  secureHandle('content-campaign:state',(_e,id:string)=>runSessionWork(()=>readCampaign(id)));
  secureHandle('content-campaign:prepare',(_e,id:string,targets:unknown)=>runSessionWork(()=>prepareCampaign(id,targets)));
  secureHandle('content-campaign:generate',(_e,id:string)=>runSessionWork(()=>generateCampaignDraft(id)));
  secureHandle('content-campaign:comments',(_e,id:string,recordId:string)=>runSessionWork(()=>refreshCampaignComments(id,recordId)));
  secureHandle('content-campaign:review',(_e,id:string,recordId:string)=>runSessionWork(()=>reviewCampaignWork(id,recordId)));
}
export async function reviewCampaignWork(taskId: string, recordId: string) {
  const c = await context(taskId), state = await readCampaign(taskId); c.check();
  if (!state.rows.some(row=>row.task.id===taskId&&row.records.some(r=>r.id===recordId))) throw Error('作品不属于当前渠道任务');
  await tickGrowthLearning(recordId); c.check();
  const result = await readGrowthLearning(c.profileId); c.check();
  if (result.error) throw Error(result.error);
  return result;
}
