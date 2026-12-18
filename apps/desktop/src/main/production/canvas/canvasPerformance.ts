import sharp from 'sharp';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { getActiveNodeVersion, getNodeImageUrl, type CanvasDetail, type CanvasNodeRecord } from '@gravity/core';
import { checkedAssetPath } from '../../assets/library/assetOpen';

type Graph = Pick<CanvasDetail, 'nodes' | 'edges'>;

function speaker(node: CanvasNodeRecord) {
  const name = node.data.speaker ?? node.data.snapshot?.name?.split(/·\s*配音\s*·/)[1];
  return typeof name === 'string' ? name.trim().slice(0, 32) : '';
}

const offscreen = /画外|旁白|幕后音|不说话|不开口|不张嘴/;

export function planPerformance(graph: Graph, videoId: string, prompt: string, sources: string[]) {
  const { nodes, edges } = graph;
  const byId = new Map(nodes.map(n => [n.id, n]));
  const inputs = edges.filter(e => e.target === videoId);
  const frame = inputs.find(e => e.targetHandle === 'first_frame');
  const refs = [...new Set(sources)];
  const portraits: { name: string; url: string }[] = [];
  const shot = frame && byId.get(frame.source);
  if (frame && shot && refs.length === 1 && refs[0] === getNodeImageUrl(shot)) {
    const characters = edges.filter(e => e.target === frame.source && e.targetHandle === 'ref_images')
      .map(e => byId.get(e.source))
      .filter((n): n is CanvasNodeRecord => !!n && n.type === 'ImageGenNode' &&
        (n.id.startsWith('node_dir_character_') || /^角色\s*·/.test(n.data.snapshot?.name ?? '')));
    for (const actor of characters.slice(0, 3)) {
      const url = getNodeImageUrl(actor);
      const name = String(actor.data.characterName || actor.data.snapshot?.name?.split('·').pop() || '').trim();
      if (url && !refs.includes(url) && !portraits.some(p => p.url === url)) portraits.push({ name, url });
    }
  }

  const audio = inputs.filter(e => e.targetHandle === 'ref_audio')
    .map(e => byId.get(e.source));
  const voice = audio.length === 1 && audio[0]?.type === 'AudioCard' ? audio[0] : undefined;
  const name = voice && speaker(voice);
  const version = voice && getActiveNodeVersion(voice);
  // Older graphs only label the speaker on the audio card.
  const legacyOff = name && voice?.data.voiceover === undefined && !prompt.includes(name) && edges.some(e => {
    const audioNode = byId.get(e.source);
    return e.targetHandle === 'ref_audio' && audioNode?.type === 'AudioCard' && speaker(audioNode) === name &&
      byId.get(e.target)?.data.params?.prompt?.includes(name + '在画外');
  });
  const isOff = voice?.data.voiceover === true || offscreen.test(name || '') ||
    (voice?.data.voiceover !== false && (offscreen.test(prompt) || legacyOff));
  const dub = voice && name && !isOff && version?.model?.startsWith('speech-') &&
    version.url === voice.data.snapshot?.media_url && version.duration && version.duration > 0
    ? { path: version.url, duration: version.duration, name, stale: version.prompt?.trim() !== voice.data.text?.trim() }
    : undefined;
  return { anchor: portraits[0]?.url, portraits, dub, isOff: Boolean(voice && isOff) };
}

export async function performanceInputs(graph: Graph, videoId: string, prompt: string, sources: string[],
  duration: number, profileRoot: string, canvasId: string) {
  const { portraits, dub, isOff } = planPerformance(graph, videoId, prompt, sources);
  const refs = [...sources];
  const dir = join(profileRoot, 'canvas', canvasId);
  // Only automatically attach generated files owned by this canvas.
  async function local(file: string) {
    if (dirname(file) !== dir) return;
    return checkedAssetPath(profileRoot, file, 'media').catch(() => undefined);
  }
  const actors: { name: string; anchor: string }[] = [];
  for (const { url: anchor, name } of portraits) {
    if (anchor && /\.(?:png|jpe?g|webp)$/i.test(anchor) && await local(anchor)) {
      actors.push({ name, anchor });
    }
  }
  if (actors.length > 0) {
    if (actors.length === 1) refs.push(actors[0].anchor);
    else {
      const panels = await Promise.all(actors.map(async ({ anchor }, i) => ({
        input: await sharp(anchor, { limitInputPixels: 48000000 }).rotate()
          .resize(480, 720, { fit: 'contain', background: '#ebebeb' }).png().toBuffer(),
        left: i * 480, top: 0,
      })));
      const board = await sharp({ create: { width: actors.length * 480, height: 720, channels: 3,
        background: '#ebebeb' } }).composite(panels).png().toBuffer();
      refs.push('data:image/png;base64,' + board.toString('base64'));
      prompt += '\n图2从左至右分别是' + actors.map(a => a.name).join('、') + '，每格仅对应一个独立主体，禁止照搬分栏排版。';
    }
    prompt += '\n以图1确定构图和出镜成员，图2仅用于校准同一角色的脸型、服装、毛色、斑纹、配饰和相对体型。保持比例与标记稳定，禁止新增角色、换脸或融合。';
  }
  if (isOff) prompt += '\n声音来自画外，画面内角色只做表情和动作反应，不跟读、不对口型。';
  let referenceAudioUrl: string | undefined;
  if (dub && /[\\/]tts_[\da-f-]{36}\.mp3$/i.test(dub.path) && await local(dub.path)) {
    if (dub.stale) throw Error('台词已修改，请先重新生成该镜配音');
    if (dub.duration > 15) throw Error('出镜对白超过 15 秒，请拆分镜头或缩短台词后重新配音');
    if ((await stat(dub.path)).size > 7_000_000) throw Error('出镜配音过大，请缩短台词后重新配音');
    duration = Math.max(duration, Math.ceil(dub.duration));
    referenceAudioUrl = 'data:audio/mp3;base64,' + (await readFile(dub.path)).toString('base64');
    prompt += `\n仅让出镜的「${dub.name}」从第0秒到第${dub.duration}秒按参考音频逐音节做口型，停顿和结束时自然闭口。其他角色只做反应。无需另创台词或字幕。`;
  }
  return { refs, prompt, duration, referenceAudioUrl, voicePath: referenceAudioUrl ? dub?.path : undefined, isOff };
}
