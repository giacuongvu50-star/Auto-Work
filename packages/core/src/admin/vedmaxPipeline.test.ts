import {expect, it} from 'vitest';
import {defaults, mapVideoMedia, parsePipeline, videoModels} from './vedmaxPipeline';
import {initial, parseWorkflow, videoSubmission} from './vedmaxWorkflow';

it.each(videoModels)('previews the submitted parameters and ordered references for %s', videoModel => {
  const pipeline = parsePipeline({...defaults, videoModel, order:['subject','script','style'],
    subject:'同一位主角', style:'自然光', portraitFirst:true, continuity:'previous', shotSeconds:10});
  const graph = parseWorkflow({...initial, pipeline, video:{input:'prepared', ratio:'9:16'}});
  const media = mapVideoMedia(pipeline, videoModel, ['scene'], 'person', 'movie', 'tail');
  expect(videoSubmission(graph, {prompt:'开门'}, media)).toEqual({
    prompt:'同一位主角\n\n开门\n\n自然光', aspect_ratio:'9:16', model:videoModel,
    resolution:videoModel==='wan3.0-video'?'720P':videoModel==='MiniMax-H3'?'768P':'480P', duration_seconds:10, generate_audio:true,
    reference_image_urls:['person','scene','tail'], reference_video_url:'movie',
  });
  expect(videoSubmission(graph, {prompt:'开门', duration:5, ratio:'16:9'}, media))
    .toMatchObject({duration_seconds:5, aspect_ratio:'16:9'});
});

it('validates first-frame conflicts and reference limits before submission', () => {
  expect(() => parsePipeline({...defaults, imageRole:'first'})).toThrow(/参考视频/);
  expect(() => parsePipeline({...defaults, imageRole:'first', videoRole:'disabled', continuity:'previous'})).toThrow(/上一镜/);
  const images = Array.from({length:9}, (_,i) => String(i));
  expect(() => mapVideoMedia(defaults, 'MiniMax-H3', images, undefined, undefined, 'tail')).toThrow(/9 张/);
  expect(mapVideoMedia(defaults, 'wan3.0-video', images, undefined, undefined, 'tail').reference_image_urls).toHaveLength(10);
  const pipeline = parsePipeline({...defaults, imageRole:'first', videoRole:'disabled'});
  const media = mapVideoMedia(pipeline, 'MiniMax-H3', ['frame']);
  expect(videoSubmission({...initial, pipeline}, {prompt:'开门'}, media)).toMatchObject({aspect_ratio:'adaptive', first_frame_url:'frame'});
});

it('restores a published four-node layout and adds the new stages', () => {
  const old = {raw:{x:14,y:49}, prepared:{x:47,y:23}, image:{x:84,y:28}, video:{x:84,y:75}};
  const graph = parseWorkflow({...initial, layout:old});
  expect(graph.layout).toMatchObject(old);
  expect(graph.layout?.delivery).toBeDefined();
});

it('submits H3 Lite at 480P by default for quick previews', () => {
  expect(videoSubmission(initial, {prompt:'快速预览'}, {})).toMatchObject({
    model:'MiniMax-H3-Lite', resolution:'480P',
  });
});
