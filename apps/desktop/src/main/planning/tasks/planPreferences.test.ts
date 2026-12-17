import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../../events', () => ({ emitToRenderer: vi.fn() }));
import { requestPlanPreferences, answerPlanPreferences, pendingPlanPreferences, clearPlanPreferences } from './planPreferences';
const value = { directions: ['实操教程'], formats: ['note'], instructions: '不写个人介绍' };
afterEach(() => { const pending = pendingPlanPreferences(); if (pending) answerPlanPreferences(pending.id, pending.profileId, null); });
it('必须确认才返回偏好，重复请求不覆盖正在等待的选择', async () => {
  const result = requestPlanPreferences('p', '产品');
  const request = pendingPlanPreferences()!;
  expect(() => requestPlanPreferences('p', '产品')).toThrow('先完成');
  expect(() => answerPlanPreferences(request.id, 'p', { ...value, directions: ['字'.repeat(121)] })).toThrow('方向无效');
  expect(pendingPlanPreferences()?.id).toBe(request.id);
  answerPlanPreferences(request.id, 'p', value);
  expect(await result).toEqual(value);
  expect(pendingPlanPreferences()).toBeNull();
});
it('取消或中断不返回生成偏好', async () => {
  const controller = new AbortController();
  const result = requestPlanPreferences('cancel', '产品', controller.signal);
  controller.abort();
  expect(await result).toBeNull();
  expect(pendingPlanPreferences()).toBeNull();
});
it('切换工作空间不能把原选择用于新空间', async () => {
  const result = requestPlanPreferences('old', '旧空间');
  expect(() => answerPlanPreferences(pendingPlanPreferences()!.id, 'new', value)).toThrow('工作空间已切换');
  expect(await result).toBeNull();
});
it('自定义输入可单独使用，禁止空白要求', async () => {
  const result = requestPlanPreferences('custom', '产品');
  const id = pendingPlanPreferences()!.id;
  expect(() => answerPlanPreferences(id, 'custom', { directions: [], formats: [], instructions: ' ' })).toThrow('至少');
  answerPlanPreferences(id, 'custom', { directions: [], formats: [], instructions: '  只做实际操作  ' });
  expect((await result)?.instructions).toBe('只做实际操作');
});

it('退出登录关闭偏好选择并清除上个会话的记忆', async () => {
  const first = requestPlanPreferences('session-profile', '产品');
  answerPlanPreferences(pendingPlanPreferences()!.id, 'session-profile', value);
  await first;
  const second = requestPlanPreferences('session-profile', '产品');
  clearPlanPreferences();
  expect(await second).toBeNull(); expect(pendingPlanPreferences()).toBeNull();
  const third = requestPlanPreferences('session-profile', '产品');
  expect(pendingPlanPreferences()!.preferences.directions).toEqual([]);
  clearPlanPreferences(); await third;
});

it('从讨论进入时以本次已确认安排预填，不混入旧渠道形式；取消不生成也不覆盖旧偏好',async()=>{
 const old=requestPlanPreferences('discussion','用户');
 answerPlanPreferences(pendingPlanPreferences()!.id,'discussion',value);await old;
 const initial = {directions:['一人一天的生活 vlog'],formats:['video_script'] as const,channels:['douyin'] as const,taskCount:2,startDate:'2026-10-29',instructions:''};
 const current=requestPlanPreferences('discussion','用户',undefined,'我：第一批两条抖音视频。',{...initial,formats:[...initial.formats],channels:[...initial.channels]});
 expect(pendingPlanPreferences()).toMatchObject({fromConversation:true,conversation:'我：第一批两条抖音视频。',preferences:initial});
 answerPlanPreferences(pendingPlanPreferences()!.id,'discussion',null);
 expect(await current).toBeNull();
 const next=requestPlanPreferences('discussion','用户');
 expect(pendingPlanPreferences()!.preferences).toEqual(value);
 answerPlanPreferences(pendingPlanPreferences()!.id,'discussion',null);await next;
});

it('新一周预填接续日期，保留已选方向',async()=>{
 const first=requestPlanPreferences('weekly','产品');answerPlanPreferences(pendingPlanPreferences()!.id,'weekly',value);await first;
 const next=requestPlanPreferences('weekly','产品',undefined,undefined,undefined,'2026-12-01');
 expect(pendingPlanPreferences()!.preferences).toMatchObject({...value,startDate:'2026-12-01'});
 clearPlanPreferences();await next;
});
