import { expect, it } from 'vitest';
import { planningConversationExcerpt } from './planningConversation';
it('只带当前安排讨论原文，不带旧主题、工具数据或推理', () => {
  expect(planningConversationExcerpt([
    {kind:'user',id:'1',content:'以前发小红书'},
    {kind:'user',id:'2',content:'我想开始安排内容。先讨论'},
    {kind:'assistant',id:'3',content:'一周几条？',reasoning:'内部推理'},
    {kind:'tool',id:'4',label:'数据',ok:true,result:'内部返回'},
    {kind:'user',id:'5',content:'只发两条抖音视频'},
  ])).toBe('我：我想开始安排内容。先讨论\n\n合伙人：一周几条？\n\n我：只发两条抖音视频');
});
it('长讨论优先保留最新更正并适配整理输入字数，不发明摘要', () => {
  const text=planningConversationExcerpt([{kind:'assistant',id:'1',content:'旧'.repeat(20000)},{kind:'user',id:'2',content:'改为 10-29 开始，只发抖音'}]);
  expect(text.length).toBeLessThanOrEqual(8000);
  expect(text.endsWith('我：改为 10-29 开始，只发抖音')).toBe(true);
  expect(planningConversationExcerpt([])).toBe('');
});
