import {expect,it} from 'vitest';
import {storyAssets} from './storyComposition';
import type {MediaJob} from '../usage/mediaQueue';
import type {Asset} from '@gravity/core';
const job={taskId:'t',kind:'video',scope:'story',pages:[{index:1,state:'succeeded',result:{assetId:'b'}},{index:0,state:'succeeded',result:{assetId:'a'}}]} as MediaJob;
const assets=[{id:'a',taskId:'t',type:'video'},{id:'b',taskId:'t',type:'video'}] as Asset[];
it('按分镜顺序选取素材，拒绝其他任务、占位和缺失素材',()=>{
 expect(storyAssets(job,assets).map(a=>a.id)).toEqual(['a','b']);
 expect(()=>storyAssets(job,[assets[0],{...assets[1],taskId:'other'}])).toThrow('不属于当前任务');
 expect(()=>storyAssets(job,[assets[0],{...assets[1],tags:['placeholder']}])).toThrow();
 expect(()=>storyAssets(job,assets.slice(0,1))).toThrow();
});
it('拒绝未完成、占位结果或非故事批次',()=>{
 expect(()=>storyAssets({...job,scope:'studio'},assets)).toThrow();
 expect(()=>storyAssets({...job,pages:[job.pages[0],{...job.pages[1],state:'failed'}]},assets)).toThrow();
 expect(()=>storyAssets({...job,pages:[job.pages[0],{...job.pages[1],result:{ok:true,assetId:'a',placeholder:true}}]},assets)).toThrow();
});
