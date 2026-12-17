import { readCreativeIntent, continueCreativeConversation, creativeWorkspace, genId, type Asset, type CreativeConversation, type CreativeGuidance, type CreativeKind } from '@gravity/core';
import { secureHandle } from '../../ipcSecurity';
import { addAsset, getActiveProfile, getActiveProfileId, getPlanTask, listAssets } from '../../repo';
import { assertSessionWork } from '../../sessionWork';
import { draftTaskError } from '../../agent/draftTaskGuard';
import { currentProvider, hasRealProvider, NO_PROVIDER_MSG } from '../../llmProvider';
import { trackGeneration } from '../../media/usage/generationActivity';

type ReadGuidance = (assets: Asset[], taskId: string, kind: CreativeKind) => CreativeGuidance | undefined;
type SaveGuidance = (taskId: string, kind: CreativeKind, value: CreativeGuidance, expected?: CreativeGuidance) => Promise<CreativeGuidance>;
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function registerCreativeConversationIpc(readGuidance: ReadGuidance, saveGuidance: SaveGuidance) {
  const locks = new Set<string>();
  async function context(taskId: string, kind: CreativeKind) {
    const profile = getActiveProfileId(), task = await getPlanTask(taskId);
    assertSessionWork();
    if (!profile || !task || !['image', 'video'].includes(kind) || (kind === 'video') !== (task.format === 'video_script') || !['douyin', 'xiaohongshu', 'zhihu', 'bilibili'].includes(task.channel)) throw Error('请选择当前工作空间的对应平台的创作任务');
    const problem = await draftTaskError(task); if (problem) throw Error(problem);
    const check = () => { assertSessionWork(); if (profile !== getActiveProfileId()) throw Error('工作空间已切换，请回到原任务继续对话'); };
    check(); return { profile, task, check };
  }
  function read(assets: Asset[], taskId: string, kind: CreativeKind, topic: string, platform: CreativeGuidance['platform']): CreativeConversation {
    const saved = readGuidance(assets, taskId, kind);
    const a = assets.filter(a => a.taskId === taskId && a.tags?.includes('creative-conversation') && a.tags.includes(kind)).sort((a,b) => b.createdAt-a.createdAt)[0];
    if (a) {
      const state = JSON.parse(a.body!) as CreativeConversation;
      if (state.topic === topic && state.platform === platform) return { ...state, confirmed: !!state.reply?.proposal && equal(saved, state.reply.proposal) };
    }
    return { id: 'new', taskId, kind, topic, platform, baseGuidance: saved, messages: [{ role: 'assistant', text: saved
      ? `上次我们想做的是：${saved.goal.replace(/[。！？.!?]+$/, '')}。这次你想保留什么，或者哪里想换一种感觉？可以直接说。`
      : `这次任务是「${topic}」。有特别想要的画面感觉吗？没有的话，可以直接按当前任务推荐样式。` }] };
  }
  async function persist(c: Awaited<ReturnType<typeof context>>, state: CreativeConversation, assets: Asset[]) {
    c.check();
    const now = Math.max(Date.now(), ...assets.filter(a => a.taskId === state.taskId && a.tags?.includes('creative-conversation')).map(a => a.createdAt + 1));
    const next = { ...state, id: genId('conversation') };
    await addAsset({ id: next.id, taskId: state.taskId, profileId: c.profile, kind: 'real', type: 'text', title: '创作对话', body: JSON.stringify(next), tags: ['creative-conversation', state.kind], createdAt: now });
    c.check(); return next;
  }
  secureHandle('creative:conversation', async (_e, taskId: string, kind: CreativeKind) => {
    const c = await context(taskId, kind), assets = await listAssets(); c.check();
    return read(assets, taskId, kind, c.task.topic, c.task.channel as CreativeGuidance['platform']);
  });
  secureHandle('creative:conversationTurn', (_e, taskId: string, kind: CreativeKind, revision: string, requestId: string, message: string) => trackGeneration(async () => {
    if (typeof message !== 'string' || !message.trim() || message.length > 2000 || typeof requestId !== 'string' || !/^[\w-]{1,100}$/.test(requestId)) throw Error('请用2000字以内说说你的想法');
    const c = await context(taskId, kind), key = c.profile + ':' + taskId + ':' + kind;
    if (locks.has(key)) throw Error('正在理解上一句话，请稍候');
    locks.add(key);
    try {
      const assets = await listAssets(); c.check();
      const current = read(assets, taskId, kind, c.task.topic, c.task.channel as CreativeGuidance['platform']);
      if (current.requestId === requestId) {
        if (current.requestText !== message.trim()) throw Error('请重新发送这一轮想法');
        return current;
      }
      if (revision !== current.id) throw Error('对话已更新，请重新载入后继续；输入仍保留');
      if (!hasRealProvider()) throw Error(NO_PROVIDER_MSG);
      const saved = readGuidance(assets, taskId, kind);
      const profile=await getActiveProfile();c.check();
      if(profile?.id!==c.profile)throw Error('工作空间已切换，请重新载入');
      const workspace=creativeWorkspace(profile);
      const messages = [...current.messages, { role: 'user' as const, text: message.trim() }];
      const materials = assets.filter(a => a.source !== 'reference' && !!a.filePath && ['image','screenshot','video'].includes(a.type) && !a.tags?.includes('placeholder'))
        .sort((a,b) => Number(b.taskId === taskId)-Number(a.taskId === taskId)).slice(0,16).map(a => ({ title: a.title.slice(0,180), type: a.type }));
      const intent=readCreativeIntent(assets,c.profile,taskId);
      const reply = await continueCreativeConversation(currentProvider(), { intent, workspace, topic: c.task.topic, angle: c.task.angle, goal: c.task.goal, userTurns: messages.filter(m => m.role === 'user').length, kind, platform: current.platform, saved, materials,
        // Keep the latest structured understanding plus bounded recent turns; persisted history stays intact.
        messages: [...(current.reply ? [{ role: 'assistant' as const, text: JSON.stringify({ understanding: current.reply.understanding, uncertain: current.reply.uncertain, proposal: current.reply.proposal }) }] : []), ...messages.slice(-18)] });
      c.check();
      const freshTask = await getPlanTask(taskId), freshAssets = await listAssets(); c.check();
      if (readCreativeIntent(freshAssets,c.profile,taskId)!==intent) throw Error('创作想法已更新，请按最新要求继续');
      if (!freshTask || freshTask.topic !== c.task.topic || freshTask.goal !== c.task.goal || freshTask.angle !== c.task.angle || freshTask.channel !== c.task.channel || freshTask.format !== c.task.format || await draftTaskError(freshTask) || !equal(saved, readGuidance(freshAssets, taskId, kind))) throw Error('任务或创作方向已改变，请重新载入后继续');
      const nextMessages = [...messages, { role: 'assistant' as const, text: reply.message, reply }];
      return persist(c, { ...current, baseGuidance: saved, messages: nextMessages.slice(-100), reply, confirmed: false, requestId, requestText: message.trim() }, freshAssets);
    } finally { locks.delete(key); }
  })());
  secureHandle('creative:confirmConversation', async (_e, taskId: string, kind: CreativeKind, revision: string) => {
    const c = await context(taskId, kind), key = c.profile + ':' + taskId + ':' + kind;
    if (locks.has(key)) throw Error('正在更新想法，请等这一轮结束');
    locks.add(key);
    try {
      const assets = await listAssets(); c.check();
      const state = read(assets, taskId, kind, c.task.topic, c.task.channel as CreativeGuidance['platform']);
      if (state.id !== revision || !state.reply?.proposal) throw Error('请先看完当前的创作方向再确认');
      if (state.confirmed) return state;
      await saveGuidance(taskId, kind, state.reply.proposal, state.baseGuidance); c.check();
      return { ...state, confirmed: true };
    } finally { locks.delete(key); }
  });
}
