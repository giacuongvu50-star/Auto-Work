// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { GeneratedContent, PlanTask } from '@gravity/core';
import MarketingVideoPanel from './MarketingVideoPanel';
vi.mock('../../generation/OpenInPlayer', () => ({ default: () => <span>预览成片</span> }));
afterEach(() => { cleanup(); localStorage.clear(); });
const task = { id: 't', topic: '日历产品介绍', format: 'video_script', channel: 'douyin', status: 'review', contentId: 'c', date: '2026-10-21' } as PlanTask;
const variants = [1, 2, 3].map(i => ({ id: `v${i}`, title: `营销方案${i}`, body: `这是一段可以制作成配音视频的产品介绍文案${i}`, hashtags: ['日历'], notes: '网址营销视频 · 痛点切入' }));
const content: GeneratedContent = { id: 'c', taskId: 't', channel: 'douyin', format: 'video_script', variants, usedAssetIds: [], createdAt: 1 };
function setup(initial: GeneratedContent | null = content, jobs: unknown[] = []) {
  const api = {
    marketing: { selectCopy: vi.fn().mockResolvedValue({ taskId: 't' }), research: vi.fn().mockResolvedValue({ ok: true, text: '读取到的产品资料', sources: [{ url: 'https://example.com' }], gaps: [] }), generate: vi.fn().mockResolvedValue(content), select: vi.fn().mockResolvedValue({ taskId: 't', filePath: '/result.mp4' }) },
    content: { get: vi.fn().mockResolvedValue(initial), update: vi.fn().mockImplementation(async (_id, patch) => ({ variants: patch.variants })) },
    settings: { creationAccess: vi.fn().mockResolvedValue({ minimax: true }), minimaxKeyStatus: vi.fn().mockResolvedValue({ configured: true }) },
    mediaJobs: { list: vi.fn().mockResolvedValue(jobs), onChanged: () => () => {}, start: vi.fn().mockResolvedValue({ id: 'j' }), resume: vi.fn(), pause: vi.fn(), cancel: vi.fn() },
  };
  Object.defineProperty(window, 'gravity', { configurable: true, value: api });
  return api;
}
async function ready() { await waitFor(() => expect(screen.getByRole('button', { name: '保存脚本' })).toBeEnabled()); }
it('网址读取、资料确认后生成方案，再把编辑后的脚本交给真实媒体队列', async () => {
  const api = setup(null);
  render(<MarketingVideoPanel tasks={[task]}/>);
  await waitFor(() => expect(screen.getByLabelText('产品网址')).toBeEnabled());
  fireEvent.change(screen.getByLabelText('产品网址'), { target: { value: 'https://example.com' } });
  fireEvent.click(screen.getByRole('button', { name: '读取网址' }));
  await waitFor(() => expect(screen.getByLabelText('确认产品信息与卖点')).toHaveValue('读取到的产品资料'));
  fireEvent.click(screen.getByRole('button', { name: '生成三个营销方案' }));
  await ready();
  expect(api.marketing.generate).toHaveBeenCalledWith({ taskId: 't', url: 'https://example.com', brief: '读取到的产品资料', reference: '' });
  fireEvent.change(screen.getByLabelText('配音文案'), { target: { value: '这是我核对过的准确产品介绍，没有虚构案例和产品承诺。' } });
  fireEvent.click(screen.getByRole('button', { name: '制作当前视频' }));
  await waitFor(() => expect(api.mediaJobs.start).toHaveBeenCalledTimes(1));
  expect(api.mediaJobs.start.mock.calls[0][0]).toMatchObject({ taskId: 't', variantId: 'v1', scope: 'marketing', kind: 'explain', pages: [{ input: { script: '这是我核对过的准确产品介绍，没有虚构案例和产品承诺。', voice: 'female', targetSeconds: 60 } }] });
});
it('批量制作分别绑定三个方案；第二条提交失败仍保留第一条的后台任务', async () => {
  const api = setup(); api.mediaJobs.start.mockResolvedValueOnce({ id: 'j1' }).mockRejectedValueOnce(new Error('配额不足'));
  render(<MarketingVideoPanel tasks={[task]}/>); await ready();
  fireEvent.click(screen.getByRole('button', { name: '制作最新三个方案' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('配额不足');
  expect(api.mediaJobs.start).toHaveBeenCalledTimes(2);
  expect(api.mediaJobs.start.mock.calls[0][0].variantId).toBe('v1');
  expect(api.mediaJobs.start.mock.calls[1][0].variantId).toBe('v2');
});
it('缺少配音服务时不入队、不覆盖已保存文案', async () => {
  const api = setup(); api.settings.minimaxKeyStatus.mockResolvedValue({ configured: false });
  render(<MarketingVideoPanel tasks={[task]}/>); await ready();
  fireEvent.click(screen.getByRole('button', { name: '制作当前视频' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('MiniMax');
  expect(api.mediaJobs.start).not.toHaveBeenCalled(); expect(api.content.update).not.toHaveBeenCalled();
});
const completed = { id: 'j', taskId: 't', variantId: 'v1', kind: 'explain', scope: 'marketing', state: 'succeeded', pages: [{ state: 'succeeded', input: { script: variants[0].body, title: variants[0].title, voice: 'female' }, result: { ok: true, filePath: '/result.mp4', assetId: 'a' } }] };
it('只有相同任务、相同脚本的真实成片能选用并进入排期，不自动发布', async () => {
  const api = setup(content, [completed]); const navigate = vi.fn();
  render(<MarketingVideoPanel tasks={[task]} onNavigate={navigate}/>); await ready();
  fireEvent.click(await screen.findByRole('button', { name: '选用成片并去排期' }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith('calendar'));
  expect(api.marketing.select).toHaveBeenCalledWith('j');
});
it('修改脚本后不能选用旧成片', async () => {
  setup(content, [completed]); render(<MarketingVideoPanel tasks={[task]}/>); await ready();
  expect(await screen.findByRole('button', { name: '选用成片并去排期' })).toBeEnabled();
  fireEvent.change(screen.getByLabelText('配音文案'), { target: { value: '修改了脚本' } });
  expect(screen.queryByRole('button', { name: '选用成片并去排期' })).not.toBeInTheDocument();
});
it('其他任务成片与占位结果不能当作当前成片选用', async () => {
  setup(content, [{ ...completed, taskId: 'other' }, { ...completed, pages: [{ ...completed.pages[0], result: { ...completed.pages[0].result, placeholder: true } }] }]);
  render(<MarketingVideoPanel tasks={[task]}/>); await ready();
  expect(screen.queryByRole('button', { name: '选用成片并去排期' })).not.toBeInTheDocument();
});
it('没有任务时提供创建入口', () => {
  setup(); const create = vi.fn(); render(<MarketingVideoPanel tasks={[]} onChooseCreation={create}/>);
  fireEvent.click(screen.getByRole('button', { name: '创建抖音视频任务' }));
  expect(create).toHaveBeenCalledWith('douyin', 'video_script');
});
it('读取失败保留手工资料，允许修订后继续', async () => {
  const api = setup(); api.marketing.research.mockResolvedValue({ ok: false, gaps: ['页面需要登录'] } as never);
  render(<MarketingVideoPanel tasks={[task]}/>); await ready();
  fireEvent.change(screen.getByLabelText('产品网址'), { target: { value: 'https://example.com' } });
  fireEvent.change(screen.getByLabelText('确认产品信息与卖点'), { target: { value: '已经手工核对的资料' } });
  fireEvent.click(screen.getByRole('button', { name: '读取网址' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('页面需要登录');
  expect(screen.getByLabelText('确认产品信息与卖点')).toHaveValue('已经手工核对的资料');
});
it('声音改动后仍能结束旧的暂停批次，不会陷入无法继续的状态', async () => {
  const api = setup(content, [{ ...completed, state: 'paused', pages: [{ ...completed.pages[0], state: 'queued', result: undefined }] }]);
  render(<MarketingVideoPanel tasks={[task]}/>); await ready();
  fireEvent.change(screen.getByLabelText('配音声音'), { target: { value: 'male' } });
  expect(await screen.findByText('脚本或声音已调整。旧批次仍可查看或结束，请重新制作后选用。')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '结束此批次' }));
  await waitFor(() => expect(api.mediaJobs.cancel).toHaveBeenCalledWith('j'));
});
it('选用成片前保存新标签，避免发布时丢失编辑', async () => {
  const api = setup(content, [completed]); render(<MarketingVideoPanel tasks={[task]}/>); await ready();
  fireEvent.change(screen.getByLabelText('发布标签（用空格分隔）'), { target: { value: '新的标签' } });
  fireEvent.click(await screen.findByRole('button', { name: '选用成片并去排期' }));
  await waitFor(() => expect(api.marketing.select).toHaveBeenCalledWith('j'));
  expect(api.content.update.mock.calls[0][1].variants[0].hashtags).toEqual(['新的标签']);
  expect(api.content.update.mock.invocationCallOrder[0]).toBeLessThan(api.marketing.select.mock.invocationCallOrder[0]);
});
it('再生成之前先保存编辑，保存失败时不会启动新生成', async () => {
  const api = setup(); api.content.update.mockRejectedValue(new Error('保存冲突，请重试'));
  render(<MarketingVideoPanel tasks={[task]}/>); await ready();
  fireEvent.change(screen.getByLabelText('产品网址'), { target: { value: 'https://example.com' } });
  fireEvent.change(screen.getByLabelText('确认产品信息与卖点'), { target: { value: '资料' } });
  fireEvent.change(screen.getByLabelText('配音文案'), { target: { value: '当前编辑不能丢失' } });
  fireEvent.click(screen.getByRole('button', { name: '再生成三个方案' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('保存冲突');
  expect(api.marketing.generate).not.toHaveBeenCalled();
  expect(screen.getByLabelText('配音文案')).toHaveValue('当前编辑不能丢失');
});
it('外部任务切换再切回保留未保存的编辑', async () => {
  const api = setup();
  api.content.get.mockImplementation(async id => id === 'c' ? content : { ...content, id: 'c2', taskId: 'other' });
  const view = render(<MarketingVideoPanel tasks={[task]}/>); await ready();
  fireEvent.change(screen.getByLabelText('配音文案'), { target: { value: '未保存的原任务编辑' } });
  view.rerender(<MarketingVideoPanel tasks={[{ ...task, id: 'other', contentId: 'c2' }]}/>);
  await ready(); expect(screen.getByLabelText('配音文案')).not.toHaveValue('未保存的原任务编辑');
  view.rerender(<MarketingVideoPanel tasks={[task]}/>);
  await waitFor(() => expect(screen.getByLabelText('配音文案')).toHaveValue('未保存的原任务编辑'));
});
it('选第二条后保持方案身份，服务端重排不改变最新三个的制作范围', async () => {
  const older = variants.map((v, i) => ({ ...v, id: 'old' + i }));
  const current = { ...content, variants: [...older, ...variants] };
  const second = { ...completed, variantId: 'v2', pages: [{ ...completed.pages[0], input: { ...completed.pages[0].input, title: variants[1].title, script: variants[1].body } }] };
  const api = setup(current, [second]);
  render(<MarketingVideoPanel tasks={[task]}/>); await ready();
  for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: '下一个方案' }));
  expect(screen.getByLabelText('视频标题')).toHaveValue('营销方案2');
  api.content.get.mockResolvedValue({ ...current, variants: [variants[1], ...older, variants[0], variants[2]] });
  fireEvent.click(screen.getByRole('button', { name: '选用成片并去排期' }));
  await waitFor(() => expect(api.marketing.select).toHaveBeenCalled());
  await ready();
  expect(screen.getByLabelText('视频标题')).toHaveValue('营销方案2');
  fireEvent.click(screen.getByRole('button', { name: '制作最新三个方案' }));
  await waitFor(() => expect(api.mediaJobs.start).toHaveBeenCalledTimes(2));
  expect(api.mediaJobs.start.mock.calls.map(call => call[0].variantId)).toEqual(['v1', 'v3']);
});

const imageTask = { ...task, format: 'note', channel: 'xiaohongshu' } as PlanTask;
const imageContent = { ...content, format: 'note', variants: variants.map(v => ({ ...v, notes: '网址营销图片 · 场景', coverIdea: `无文字的产品使用场景${v.id}` })) } as GeneratedContent;
const copyContent = { ...content, format: 'note', variants: variants.map(v => ({ ...v, notes: '网址营销文案 · 场景' })) } as GeneratedContent;
it('图片使用真实绘图队列和所编辑画面，不要求配音密钥', async () => {
  const api = setup(imageContent);
  render(<MarketingVideoPanel initialKind="image" tasks={[imageTask]}/>);
  await waitFor(() => expect(screen.getByRole('button', { name: '保存方案' })).toBeEnabled());
  fireEvent.change(screen.getByLabelText('画面描述'), { target: { value: '新的场景，柔和光线，无文字' } });
  fireEvent.click(screen.getByRole('button', { name: '制作当前图片' }));
  await waitFor(() => expect(api.mediaJobs.start).toHaveBeenCalledTimes(1));
  expect(api.settings.minimaxKeyStatus).not.toHaveBeenCalled();
  expect(api.mediaJobs.start.mock.calls[0][0]).toMatchObject({ kind: 'image', scope: 'marketing:image', variantId: 'v1', pages: [{ input: { prompt: '新的场景，柔和光线，无文字', quality: 'standard', aspectRatio: '3:4' } }] });
});
it('图片服务不可用时保留编辑且不入队', async () => {
  const api = setup(imageContent); api.settings.creationAccess.mockResolvedValue({ minimax: false });
  render(<MarketingVideoPanel initialKind="image" tasks={[imageTask]}/>);
  await waitFor(() => expect(screen.getByRole('button', { name: '保存方案' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: '制作当前图片' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('配置 MiniMax API Key');
  expect(api.mediaJobs.start).not.toHaveBeenCalled();
});
it('文案选用前保存编辑，直接进入排期且不调用媒体服务', async () => {
  const api = setup(copyContent); const navigate = vi.fn();
  render(<MarketingVideoPanel initialKind="copy" tasks={[imageTask]} onNavigate={navigate}/>);
  await waitFor(() => expect(screen.getByRole('button', { name: '保存方案' })).toBeEnabled());
  fireEvent.change(screen.getByLabelText('发布正文'), { target: { value: '核对过的发布正文' } });
  fireEvent.click(screen.getByRole('button', { name: '选用文案并去排期' }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith('calendar'));
  expect(api.content.update.mock.calls[0][1].variants[0].body).toBe('核对过的发布正文');
  expect(api.marketing.selectCopy).toHaveBeenCalledWith({ taskId: 't', variantId: 'v1' });
  expect(api.mediaJobs.start).not.toHaveBeenCalled();
});
it('切换创作类型前保存；保存失败保持原类型和编辑', async () => {
  const api = setup(copyContent); api.content.update.mockRejectedValue(new Error('保存失败'));
  render(<MarketingVideoPanel initialKind="copy" tasks={[imageTask]}/>);
  await waitFor(() => expect(screen.getByRole('button', { name: '保存方案' })).toBeEnabled());
  fireEvent.change(screen.getByLabelText('发布正文'), { target: { value: '未保存的发布正文' } });
  fireEvent.click(screen.getByRole('button', { name: '图片' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('保存失败');
  expect(screen.getByRole('button', { name: '文案' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByLabelText('发布正文')).toHaveValue('未保存的发布正文');
});
it('不同任务的创作类型复用已确认产品资料', async () => {
  setup(copyContent);
  render(<MarketingVideoPanel initialKind="copy" tasks={[imageTask, { ...task, id: 'video-task' }]}/>);
  await waitFor(() => expect(screen.getByRole('button', { name: '保存方案' })).toBeEnabled());
  fireEvent.change(screen.getByLabelText('产品网址'), { target: { value: 'https://example.com/shared' } });
  fireEvent.change(screen.getByLabelText('确认产品信息与卖点'), { target: { value: '同一产品的已确认资料' } });
  fireEvent.click(screen.getByRole('button', { name: '视频' }));
  await waitFor(() => expect(screen.getByLabelText('产品网址')).toBeEnabled());
  expect(screen.getByLabelText('产品网址')).toHaveValue('https://example.com/shared');
  expect(screen.getByLabelText('确认产品信息与卖点')).toHaveValue('同一产品的已确认资料');
});
it('图片选用保存配文并关联真实成图；改画面后旧图不能选用', async () => {
  const imageJob = { ...completed, scope: 'marketing:image', kind: 'image', pages: [{ state: 'succeeded', input: { prompt: imageContent.variants[0].coverIdea }, result: { ok: true, filePath: '/result.png', assetId: 'image-asset', mimeType: 'image/png' } }] };
  const api = setup(imageContent, [imageJob]); const navigate = vi.fn();
  api.marketing.select.mockResolvedValue({ taskId: 't', filePath: '/result.png' });
  render(<MarketingVideoPanel initialKind="image" tasks={[imageTask]} onNavigate={navigate}/>);
  const choose = await screen.findByRole('button', { name: '选用图片并去排期' });
  fireEvent.change(screen.getByLabelText('发布正文'), { target: { value: '修改过的图片配文' } });
  fireEvent.click(choose);
  await waitFor(() => expect(navigate).toHaveBeenCalledWith('calendar'));
  expect(api.content.update.mock.calls[0][1].variants[0].body).toBe('修改过的图片配文');
  expect(api.marketing.select).toHaveBeenCalledWith('j');
  fireEvent.change(screen.getByLabelText('画面描述'), { target: { value: '另一个画面' } });
  expect(screen.queryByRole('button', { name: '选用图片并去排期' })).not.toBeInTheDocument();
});
it('选用文案后读取新版本，返回编辑使用最新 revision', async () => {
  const api = setup({ ...copyContent, revision: "1" });
  api.marketing.selectCopy.mockImplementation(async () => { api.content.get.mockResolvedValue({ ...copyContent, revision: "3" }); return { taskId: 't' }; });
  const navigate = vi.fn();
  render(<MarketingVideoPanel initialKind="copy" tasks={[imageTask]} onNavigate={navigate}/>);
  await waitFor(() => expect(screen.getByRole('button', { name: '保存方案' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: '选用文案并去排期' }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith('calendar'));
  fireEvent.change(screen.getByLabelText('发布正文'), { target: { value: '再次编辑的正文' } });
  fireEvent.click(screen.getByRole('button', { name: '保存方案' }));
  await waitFor(() => expect(api.content.update).toHaveBeenCalledTimes(2));
  expect(api.content.update.mock.calls[1][1].expectedRevision).toBe("3");
});
it('选用后精确打开当前任务，避免日历保留上一条任务', async () => {
  setup(copyContent); const openTask = vi.fn(); const navigate = vi.fn();
  render(<MarketingVideoPanel initialKind="copy" tasks={[imageTask]} onOpenTask={openTask} onNavigate={navigate}/>);
  await waitFor(() => expect(screen.getByRole('button', { name: '保存方案' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: '选用文案并去排期' }));
  await waitFor(() => expect(openTask).toHaveBeenCalledWith('t'));
  expect(navigate).not.toHaveBeenCalled();
});
