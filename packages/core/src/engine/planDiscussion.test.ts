import { expect, it, vi } from 'vitest';
import { summarizePlanDiscussion } from './planDiscussion';
import { parsePlanPreferences } from '../creative/planning/plan-preferences';
import type { LLMProvider } from '../providers/types';

const agreed = { directions:['一人一天的生活 vlog'], formats:['video_script'], channels:['douyin'], taskCount:2, startDate:'2026-10-29', cadence:'每周2条，日期灵活', instructions:'不做固定主题系列，小红书暂不安排' };
const response = (value: unknown) => ({content:JSON.stringify(value),toolCalls:[],finishReason:'stop'});
it('保留具体方向与最终选择，原文作为资料单独传入', async () => {
  const complete = vi.fn().mockResolvedValue(response(agreed));
  const discussion = '我：小红书先不做，首批两条抖音视频，记录一人一天。';
  expect(await summarizePlanDiscussion({name:'fake',complete},discussion)).toEqual(agreed);
  expect(JSON.parse(complete.mock.calls[0][0].messages[1].content)).toEqual({conversation:discussion});
});
it('未知内容留空，不套用任何个人经历、图文或示例日期', async () => {
  const complete = vi.fn().mockResolvedValue(response({directions:[],formats:[],channels:[],taskCount:null,startDate:null,cadence:null,instructions:''}));
  expect(await summarizePlanDiscussion({name:'fake',complete},'我：想做点内容')).toEqual({directions:[],formats:[],channels:[],instructions:''});
});
it('平台与形式不匹配时重试，不把无效选择送到确认页', async () => {
  const complete = vi.fn().mockResolvedValueOnce(response({...agreed,formats:['article']})).mockResolvedValue(response(agreed));
  expect(await summarizePlanDiscussion({name:'fake',complete},'我：两条视频')).toEqual(agreed);
  expect(complete).toHaveBeenCalledTimes(2);
});
it('取消后不返回草案；模拟模型不冒充讨论整理', async () => {
  const controller = new AbortController();
  const provider: LLMProvider = {name:'fake',complete:async()=>{controller.abort();return response(agreed);}};
  await expect(summarizePlanDiscussion(provider,'讨论',controller.signal)).rejects.toThrow();
  await expect(summarizePlanDiscussion({...provider,name:'mock'},'讨论')).rejects.toThrow('配置模型');
});
it('日期和篇数必须有效，具体方向不局限于旧的泛分类', () => {
  expect(parsePlanPreferences(agreed)).toEqual(agreed);
  for (const value of [{taskCount:0},{taskCount:2.5},{startDate:'2026-02-30'},{channels:['invalid']}]) {
    expect(()=>parsePlanPreferences({...agreed,...value})).toThrow();
  }
});
