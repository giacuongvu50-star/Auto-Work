import { describe,it,expect } from 'vitest';
import {videoScriptMessages,parseVideoScript,validateVideoScriptRequest,VIDEO_CREATION_TYPES,type VideoScriptRequest} from './videoScript';
import type {PlanTask} from '../types';
const task={id:'t',topic:'软件上线检查',channel:'douyin',angle:'减少遗漏',goal:'解释'} as PlanTask;
const req=(type:VideoScriptRequest['type']):VideoScriptRequest=>({taskId:'t',type,duration:type==='story'||type==='visual'?5:60,...(type==='story'?{shotCount:3}:{})});
describe('按视频类型生成脚本',()=>{
 it('四种类型分别约束画面、配音、人物台词和故事连续性',()=>{
  const expected={visual:'一个连续场景',narrated:'无人出镜',presenter:'单人面对镜头',story:'下一镜接续上一镜'};
  for(const type of VIDEO_CREATION_TYPES){const messages=videoScriptMessages(task,'真实资料',req(type));expect(messages[0].content).toContain(expected[type]);expect(JSON.parse(messages[1].content)).toMatchObject({videoType:type,source:'真实资料',ratio:'9:16'});}
 });
 it('故事严格保留镜头数，拒绝截断和其他类型输出',()=>{
  const raw=JSON.stringify({type:'story',script:'',continuity:'同一人物服装与场景',scenes:['起点','推进','收束']});
  expect(parseVideoScript(raw,req('story')).scenes).toHaveLength(3);
  expect(()=>parseVideoScript(raw,{type:'story',shotCount:4})).toThrow('不匹配');
  expect(()=>parseVideoScript(raw,req('narrated'))).toThrow('格式');
 });
 it('口播只接收台词结构，不接收故事字段或空脚本',()=>{
  expect(parseVideoScript(JSON.stringify({type:'presenter',script:'先检查备份。',continuity:'',scenes:[]}),req('presenter')).script).toBe('先检查备份。');
  expect(()=>parseVideoScript(JSON.stringify({type:'presenter',script:'',continuity:'',scenes:[]}),req('presenter'))).toThrow('不匹配');
 });
 it('拒绝错误时长、镜头数量和超长草稿',()=>{
  expect(()=>validateVideoScriptRequest({...req('visual'),duration:60})).toThrow('时长');
  expect(()=>validateVideoScriptRequest({...req('story'),shotCount:7})).toThrow('镜头');
  expect(()=>validateVideoScriptRequest({...req('narrated'),currentDraft:'x'.repeat(40001)})).toThrow('过长');
 });
});


it('分镜按用户每镜时长保留总时长与道具交接，朗读稿不混入导演规则',()=>{
 const request={...req('story'),duration:10,shotCount:4};
 const story=videoScriptMessages(task,'水彩画风，右手把杯子递给同伴',request);
 expect(JSON.parse(story[1].content)).toMatchObject({durationSeconds:10,totalDurationSeconds:40,shotCount:4});
 expect(story[0].content).toContain('哪只手持有什么');
 expect(story[0].content).toContain('每条scenes仍须自足');
 expect(story[0].content).toContain('不默认写实');
 for(const type of ['narrated','presenter'] as const){
  const voice=videoScriptMessages(task,'确认过的台词',req(type));
  expect(voice[0].content).not.toContain('镜头导演规则');
  expect(voice[0].content).not.toContain('哪只手持有什么');
  expect(voice[0].content).toContain('不把构图、材质、运镜');
 }
});
