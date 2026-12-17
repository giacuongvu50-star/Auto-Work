import { describe, expect, it } from 'vitest';
import {
  buildGraphFromDirectorPlan,
  buildPhotoCarouselGraphFromPlan,
  BUILTIN_WORKFLOW_BLUEPRINTS,
  computeAutoLayoutPositions,
  computeBoundingFrame,
  computeDownstreamNodeIds,
  computeExecutionLayers,
  fallbackDirectorPlan,
  isConnectionAllowed,
  resolveUpstreamInputs,
  stripNodesForTemplate,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
} from './index';

function makeNode(
  id: string,
  type: CanvasNodeRecord['type'],
  data: CanvasNodeRecord['data'] = {},
  pos = { x: 0, y: 0 }
): CanvasNodeRecord {
  return { id, type, position: pos, data };
}

describe('@gravity/core canvas domain', () => {
  it('validates typed ports, FinalCutNode clips, and VideoGenNode last_frame continuity', () => {
    const img = makeNode('img1', 'ImageGenNode', {
      versions: [{ id: 'v1', url: 'canvas/a.png', created_at: '' }],
      active_version_id: 'v1',
    });
    const vid1 = makeNode('vid1', 'VideoGenNode', {
      snapshot: { media_url: 'canvas/v1.mp4', last_frame_url: 'canvas/v1_tail.jpg' },
    });
    const vid2 = makeNode('vid2', 'VideoGenNode');
    const finalNode = makeNode('final1', 'FinalCutNode');
    const audio = makeNode('aud1', 'AudioCard', { snapshot: { media_url: 'canvas/a.mp3' } });

    expect(isConnectionAllowed(img, vid1, [], 'first_frame', 'image')).toBe(true);
    expect(isConnectionAllowed(audio, vid1, [], 'first_frame', 'audio')).toBe(false);
    expect(isConnectionAllowed(audio, vid1, [], 'ref_audio', 'audio')).toBe(true);
    expect(isConnectionAllowed(vid1, vid2, [], 'first_frame', 'last_frame')).toBe(true);
    expect(isConnectionAllowed(vid1, finalNode, [], 'clips', 'video')).toBe(true);

    const edges: CanvasEdgeRecord[] = [
      {
        id: 'e1',
        source: 'vid1',
        target: 'vid2',
        sourceHandle: 'last_frame',
        targetHandle: 'first_frame',
        data: { role: 'continuity_next' },
      },
      {
        id: 'e2',
        source: 'vid1',
        target: 'final1',
        sourceHandle: 'video',
        targetHandle: 'clips',
      },
    ];

    const up2 = resolveUpstreamInputs('vid2', [img, vid1, vid2, finalNode, audio], edges);
    expect(up2.firstFrameUrl).toBe('canvas/v1_tail.jpg');

    const upFinal = resolveUpstreamInputs('final1', [img, vid1, vid2, finalNode, audio], edges);
    expect(upFinal.videoUrls).toEqual(['canvas/v1.mp4']);
  });

  it('computes DAG execution layers and partial downstream rerun subgraphs', () => {
    const nodes: CanvasNodeRecord[] = [
      makeNode('char', 'ImageGenNode', { params: { prompt: '主角' } }),
      makeNode('s1_img', 'ImageGenNode', { params: { prompt: '镜1' } }),
      makeNode('s1_vid', 'VideoGenNode', { params: { prompt: '镜1视频' } }),
      makeNode('s2_vid', 'VideoGenNode', { params: { prompt: '镜2视频' } }),
      makeNode('final', 'FinalCutNode'),
    ];
    const edges: CanvasEdgeRecord[] = [
      { id: 'e1', source: 'char', target: 's1_img' },
      { id: 'e2', source: 's1_img', target: 's1_vid' },
      { id: 'e3', source: 's1_vid', target: 's2_vid', sourceHandle: 'last_frame', targetHandle: 'first_frame' },
      { id: 'e4', source: 's1_vid', target: 'final', sourceHandle: 'video', targetHandle: 'clips' },
      { id: 'e5', source: 's2_vid', target: 'final', sourceHandle: 'video', targetHandle: 'clips' },
    ];

    const allLayers = computeExecutionLayers(nodes, edges);
    expect(allLayers.map((l) => l.nodeIds)).toEqual([
      ['char'],
      ['s1_img'],
      ['s1_vid'],
      ['s2_vid'],
      ['final'],
    ]);

    const downstream = computeDownstreamNodeIds('s1_vid', nodes, edges);
    expect(Array.from(downstream).sort()).toEqual(['final', 's1_vid', 's2_vid']);

    const subLayers = computeExecutionLayers(nodes, edges, {
      forceRerun: true,
      targetNodeIds: downstream,
    });
    expect(subLayers.map((l) => l.nodeIds)).toEqual([['s1_vid'], ['s2_vid'], ['final']]);
  });

  it('builds 4-zone director graphs, continuity chains, auto-layout, and stripped templates', () => {
    const plan = fallbackDirectorPlan('温馨家庭合照短片', '电影感', 2);
    const { nodes, edges } = buildGraphFromDirectorPlan(plan, { x: 80, y: 110 }, {
      continuityChain: true,
      aspectRatio: '9:16',
    });

    expect(nodes.filter((n) => n.type === 'GroupFrame')).toHaveLength(4);
    expect(nodes.filter((n) => n.type === 'FinalCutNode')).toHaveLength(1);
    expect(edges.filter((e) => e.sourceHandle === 'last_frame')).toHaveLength(1);
    expect(edges.filter((e) => e.targetHandle === 'clips')).toHaveLength(2);

    const layout = computeAutoLayoutPositions(nodes, edges);
    expect(layout.size).toBeGreaterThan(0);

    const bounds = computeBoundingFrame(nodes);
    expect(bounds).not.toBeNull();

    const stripped = stripNodesForTemplate([
      makeNode('n1', 'ImageGenNode', {
        ref_id: 'asset_1',
        versions: [{ id: 'v1', url: 'x.png', created_at: '' }],
        snapshot: { name: '设定', media_url: 'x.png', consistency_score: 92 },
      }),
    ]);
    expect(stripped[0].data.ref_id).toBeNull();
    expect(stripped[0].data.versions).toBeUndefined();
    expect(stripped[0].data.snapshot?.media_url).toBeNull();

    expect(BUILTIN_WORKFLOW_BLUEPRINTS.length).toBeGreaterThanOrEqual(4);
    const photoCarousel = BUILTIN_WORKFLOW_BLUEPRINTS.find((b) => b.id === 'builtin-photo-carousel');
    expect(photoCarousel).toBeDefined();
    const graph = photoCarousel!.build();
    const imageNodes = graph.nodes.filter((n) => n.type === 'ImageGenNode');
    expect(imageNodes).toHaveLength(5);
    expect(imageNodes.every((n) => n.data.params?.aspect_ratio === '3:4')).toBe(true);
    expect(graph.edges).toHaveLength(4);
    expect(graph.edges.every((e) => e.targetHandle === 'ref_images')).toBe(true);
  });

  it('builds 2-zone photo carousel graphs and schedules style ref before slides', () => {
    const plan = fallbackDirectorPlan('钳多多生活记忆多图图文', '日系清新', 4);
    const { nodes, edges } = buildPhotoCarouselGraphFromPlan(plan, { x: 80, y: 110 }, { aspectRatio: '3:4' });
    expect(nodes.filter((n) => n.type === 'GroupFrame')).toHaveLength(2);
    expect(nodes.filter((n) => n.type === 'VideoGenNode')).toHaveLength(0);
    expect(nodes.filter((n) => n.type === 'FinalCutNode')).toHaveLength(0);
    const imgs = nodes.filter((n) => n.type === 'ImageGenNode');
    expect(imgs).toHaveLength(5);
    expect(imgs.every((n) => n.data.params?.aspect_ratio === '3:4')).toBe(true);
    expect(edges).toHaveLength(4);

    const layers = computeExecutionLayers(nodes, edges);
    expect(layers).toHaveLength(2);
    expect(layers[0].nodeIds).toHaveLength(1);
    expect(layers[1].nodeIds).toHaveLength(4);
  });
});
