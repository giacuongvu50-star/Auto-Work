// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import PlanPreferencesDialog from './PlanPreferencesDialog';
afterEach(cleanup);
it('聊天入口预填真实方向、视频、抖音、篇数与日期，可编辑后确认', async () => {
  HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  HTMLDialogElement.prototype.close = function() { this.open = false; };
  const preferences = {directions:['一人一天的生活 vlog'],formats:['video_script'],channels:['douyin'],taskCount:2,startDate:'2026-10-29',cadence:'每周2条，日期灵活',instructions:'不做主题系列'};
  const answer = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window,'gravity',{configurable:true,value:{planPreferences:{pending:vi.fn().mockResolvedValue({id:'discussion',profileId:'p',profileName:'我的空间',fromConversation:true,conversation:'我：先不发小红书',preferences}),subscribe:()=>()=>{},answer}}});
  render(<PlanPreferencesDialog/>);
  const submit = await screen.findByRole('button',{name:'确认并创建计划'});
  expect((screen.getByLabelText('内容方向') as HTMLTextAreaElement).value).toBe('一人一天的生活 vlog');
  expect((screen.getByLabelText('视频') as HTMLInputElement).checked).toBe(true);
  expect((screen.getByLabelText('图文笔记') as HTMLInputElement).checked).toBe(false);
  expect((screen.getByLabelText('抖音') as HTMLInputElement).checked).toBe(true);
  expect((screen.getByLabelText('小红书') as HTMLInputElement).checked).toBe(false);
  expect((screen.getByLabelText('本批篇数') as HTMLInputElement).value).toBe('2');
  expect((screen.getByLabelText('第一条日期') as HTMLInputElement).value).toBe('2026-10-29');
  fireEvent.change(screen.getByLabelText('内容方向'),{target:{value:'  下班后的生活 vlog\n'}});
  fireEvent.click(submit);
  await waitFor(()=>expect(answer).toHaveBeenCalledWith('discussion',{...preferences,directions:['下班后的生活 vlog']}));
});
it('多选方向、形式和自定义要求提交同一份偏好', async () => {
  HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  HTMLDialogElement.prototype.close = function() { this.open = false; };
  const answer = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window, 'gravity', { configurable: true, value: { planPreferences: {
    pending: vi.fn().mockResolvedValue({ id: 'request', profileId: 'p', profileName: '我的产品', preferences: { directions: [], formats: [], instructions: '' } }),
    subscribe: () => () => {}, answer,
  } } });
  render(<PlanPreferencesDialog />);
  const submit = await screen.findByRole('button', { name: '按这些偏好生成计划' });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('实操教程'));
  fireEvent.click(screen.getByLabelText('案例拆解'));
  fireEvent.click(screen.getByLabelText('图文笔记'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '不要个人介绍' } });
  fireEvent.click(submit);
  await waitFor(() => expect(answer).toHaveBeenCalledWith('request', { directions: ['实操教程', '案例拆解'], formats: ['note'], instructions: '不要个人介绍' }));
});
