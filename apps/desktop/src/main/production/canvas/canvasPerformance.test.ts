import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { buildGraphFromDirectorPlan } from '@gravity/core';
import { performanceInputs, planPerformance } from './canvasPerformance';

let root = '';
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = '';
});

async function fixture(voiceover = false) {
  root = await mkdtemp(join(tmpdir(), 'performance-'));
  const dir = join(root, 'canvas', 'demo');
  await mkdir(dir, { recursive: true });
  const graph = buildGraphFromDirectorPlan({
    title: '短剧', source: 'llm', characters: [{ name: '小明', prompt: '蓝衣' }], scenes: [],
    shots: [{ title: '问好', image_prompt: '门前', video_prompt: '挥手', dialogue: '你好', speaker: '小明', voiceover }],
  });
  const video = graph.nodes.find(n => n.type === 'VideoGenNode')!;
  const frame = graph.edges.find(e => e.targetHandle === 'first_frame')!.source;
  const character = graph.nodes.find(n => n.data.snapshot?.name?.startsWith('角色'))!;
  const audio = graph.nodes.find(n => n.type === 'AudioCard')!;
  const url = join(dir, 'tts_12345678-1234-1234-1234-123456789012.mp3');
  const image = join(dir, 'actor.jpg');
  await writeFile(url, 'ID3mock');
  await writeFile(image, Buffer.from([255, 216, 255, 224]));
  character.data.snapshot!.media_url = image;
  graph.nodes.find(n => n.id === frame)!.data.snapshot!.media_url = 'frame';
  audio.data.snapshot!.media_url = url;
  audio.data.versions = [{ id: 'v1', url, duration: 5.2, prompt: '你好', model: 'speech-2.6-turbo', created_at: '' }];
  audio.data.active_version_id = 'v1';
  const run = () => performanceInputs(graph, video.id, '挥手', ['frame'], 5, root, 'demo');
  return { graph, video, audio, image, run };
}

it('uses the actor sheet after the shot and follows the actual speaking time', async () => {
  const { run, image } = await fixture();
  const result = await run();
  expect(result.refs).toEqual(['frame', image]);
  expect(result.duration).toBe(6);
  expect(result.prompt).toContain('小明');
  expect(result.referenceAudioUrl).toMatch(/^data:audio\/mp3;base64,/);
});

it('keeps narration off camera and respects a manually chosen second image', async () => {
  const { run, graph, video } = await fixture(true);
  const result = await run();
  expect(result.referenceAudioUrl).toBeUndefined();
  expect(result.prompt).toContain('不跟读');
  expect(planPerformance(graph, video.id, '', ['frame', 'manual']).anchor).toBeUndefined();
});

it('does not upload imported or other-canvas audio or reuse disconnected characters', async () => {
  const { graph, video, audio } = await fixture();
  graph.edges = graph.edges.filter(e => e.target === video.id);
  const result = await performanceInputs(graph, video.id, '', ['frame'], 5, root, 'other');
  expect(result.refs).toEqual(['frame']);
  expect(result.referenceAudioUrl).toBeUndefined();
  audio.data.versions![0].model = 'local';
  expect(planPerformance(graph, video.id, '', ['frame']).dub).toBeUndefined();
});

it('blocks stale dialogue and overlong takes before generation', async () => {
  const { audio, run } = await fixture();
  audio.data.text = '再见';
  await expect(run()).rejects.toThrow('台词已修改');
  audio.data.text = '你好';
  audio.data.versions![0].duration = 16;
  await expect(run()).rejects.toThrow('拆分镜头');
});

it('selects only visible characters in cast order, including solo and empty shots', () => {
  const graph = buildGraphFromDirectorPlan({
    title: '群戏', source: 'llm', characters: ['甲','乙'].map(name => ({ name, prompt: name })), scenes: [],
    shots: [['乙','甲'], ['甲'], []].map(cast => ({ title: '拍摄', image_prompt: '画面', video_prompt: '动作', cast })),
  });
  const actors = graph.nodes.filter(n => n.data.characterName);
  for (const n of actors) n.data.snapshot!.media_url = String(n.data.characterName);
  const refs = graph.nodes.filter(n => n.type === 'VideoGenNode').map(n => {
    const frame = graph.edges.find(e => e.target === n.id && e.targetHandle === 'first_frame')!;
    graph.nodes.find(m => m.id === frame.source)!.data.snapshot!.media_url = 'frame';
    return planPerformance(graph, n.id, '', ['frame']).portraits.map(actor => actor.name);
  });
  expect(refs).toEqual([['乙','甲'], ['甲'], []]);
});
