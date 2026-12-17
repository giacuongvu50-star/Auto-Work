import { expect, it } from 'vitest';
import type { Asset, PlanTask } from '@gravity/core';
import { taskVideoReferences } from './taskVideoReferences';
const task = { id:'t',profileId:'p' } as PlanTask;
const asset = (id:string, patch:Partial<Asset> = {}) => ({id,taskId:'t',profileId:'p',type:'video',source:'reference',filePath:`/${id}.mp4`,createdAt:1,...patch} as Asset);
it('隔离其他任务和档案、删除资产、截图及无文件记录',()=>{
  const refs=[asset('mine'),asset('other',{taskId:'other'}),asset('wrong-profile',{profileId:'other'}),asset('deleted',{deletedAt:1}),asset('frames',{tags:['reference-playback-frames']}),asset('missing',{filePath:undefined})];
  expect(taskVideoReferences(refs,task).map(a=>a.id)).toEqual(['mine']);
});
it('同源完整视频只保留一个，已有方案引用优先于较新文件',()=>{
  const refs=[asset('original',{sourceMeta:{platformUrl:'https://example.com/one',platformNoteId:'one',collectedAt:1}}),asset('recording',{createdAt:2,sourceMeta:{platformUrl:'https://example.com/one',platformNoteId:'one',collectedAt:1}})];
  expect(taskVideoReferences(refs,task).map(a=>a.id)).toEqual(['recording']);
  expect(taskVideoReferences(refs,task,[],'original').map(a=>a.id)).toEqual(['original']);
});
it('明确采用的参考可以恢复，多个不同来源仍保留供选择',()=>{
  const refs=[asset('mine'),asset('adopted',{taskId:'older'}),asset('unrelated',{taskId:'older'})];
  expect(taskVideoReferences(refs,task,['adopted']).map(a=>a.id)).toEqual(['mine','adopted']);
});
