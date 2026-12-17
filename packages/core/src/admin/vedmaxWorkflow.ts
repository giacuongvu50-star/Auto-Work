import {defaultVideoDuration, isH3Model, videoResolutions, type VideoGenerateRequest} from '../providers/video';
import {assemblePrompt,defaults,parsePipeline,type mapVideoMedia,type Pipeline} from './vedmaxPipeline';
export const ratios = ['1:1', '16:9', '9:16'] as const;
export type Branch = 'image' | 'video';
export type Input = 'raw' | 'prepared';
export type Rule = {id:string; text:string};
type GenerationNode = {input:Input; ratio:string; rules?:Rule[]};
export const defaultLayout = {
  raw:{x:11,y:40}, prepared:{x:34,y:17}, references:{x:34,y:70}, shots:{x:54,y:84}, image:{x:65,y:28}, video:{x:72,y:65}, delivery:{x:89,y:44},
};
export type Workflow = {
  pipeline?: Pipeline;
  layout?: typeof defaultLayout;
  whitespace: 'trim' | 'keep';
  image: GenerationNode;
  video: GenerationNode;
  audio: boolean;
};
export const initial: Workflow = {
  whitespace: 'keep', image: {input:'raw', ratio:'1:1'},
  video: {input:'raw', ratio:'16:9'}, audio:true,
};
export function parseWorkflow(value: unknown, mode:'published'|'draft'='published'): Workflow {
  const graph = value as Workflow | null;
  if (!graph || !['trim','keep'].includes(graph.whitespace) || typeof graph.audio !== 'boolean')
    throw Error('无效的工作流设置');
  function branch(kind: Branch) {
    const entry = graph?.[kind];
    if (!entry || !['raw','prepared'].includes(entry.input) || !ratios.some(r => r === entry.ratio))
      throw Error('无效的节点连线或画幅');
    if (entry.rules === undefined) return {input:entry.input, ratio:entry.ratio};
    if (!Array.isArray(entry.rules) || entry.rules.length > 12) throw Error('生成要求数量无效');
    const ids = new Set<string>();
    const rules = entry.rules.map(rule => {
      if (!rule || typeof rule.id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(rule.id) ||
          ids.has(rule.id) || typeof rule.text !== 'string' || (mode==='published' && !rule.text.trim()) || rule.text.length > 1000)
        throw Error('生成要求无效');
      ids.add(rule.id);
      return {id:rule.id,text:rule.text};
    });
    return {input:entry.input, ratio:entry.ratio, rules};
  }
  let layout: typeof defaultLayout | undefined;
  if (graph.layout !== undefined) {
    layout = {...defaultLayout};
    for (const id of Object.keys(defaultLayout) as (keyof typeof defaultLayout)[]) {
      const point = graph.layout?.[id];
      if (point===undefined && (id==='references'||id==='shots'||id==='delivery'))continue;
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
          point.x < 11 || point.x > 89 || point.y < 15 || point.y > 85) throw Error('节点位置无效');
      layout[id] = {x:point.x,y:point.y};
    }
  }
  return {...(graph.pipeline===undefined?{}:{pipeline:parsePipeline(graph.pipeline,mode)}),...(layout ? {layout} : {}),whitespace:graph.whitespace,image:branch('image'),video:branch('video'),audio:graph.audio};
}
export function resolveInputs(graph: Workflow, kind: Branch, prompt: string, ratio?: string | null) {
  const node = graph[kind];
  const base = node.input === 'prepared' && graph.whitespace === 'trim' ? prompt.trim() : prompt;
  const assembled = node.input==='prepared' ? assemblePrompt(graph.pipeline??defaults,base) : base;
  const instructions = (node.rules ?? []).map(rule => rule.text.trim()).filter(Boolean);
  return {
    prompt: [assembled,...instructions].join('\n\n'),
    aspect_ratio: ratio ?? node.ratio,
  };
}

/** Assemble the same Vedmax submission for the admin sample and desktop transport. */
export function videoSubmission(
  graph: Workflow,
  request: Pick<VideoGenerateRequest, 'prompt' | 'modelId' | 'resolution' | 'duration' | 'ratio' | 'audio'>,
  media: ReturnType<typeof mapVideoMedia>,
) {
  const pipeline = graph.pipeline ?? defaults;
  const model = request.modelId ?? pipeline.videoModel;
  const resolution = request.resolution ?? videoResolutions(model)[0]!;
  const inputs = resolveInputs(graph, 'video', request.prompt, request.ratio);
  return {
    model,
    ...inputs,
    aspect_ratio: media.first_frame_url && isH3Model(model) ? 'adaptive' : inputs.aspect_ratio,
    resolution,
    duration_seconds: request.duration ?? pipeline.shotSeconds ?? defaultVideoDuration(model, resolution),
    generate_audio: request.audio ?? graph.audio,
    ...media,
  };
}
