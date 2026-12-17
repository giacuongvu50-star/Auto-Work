import { describe, expect, it } from 'vitest';
import { buildCanvasExecutionPlan, extractCanvasCoverUrl } from './dag';
import type { CanvasEdgeRecord, CanvasNodeRecord } from './types';

function makeNode(id: string, type: string, extra: Partial<CanvasNodeRecord['data']> = {}): CanvasNodeRecord {
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    data: {
      snapshot: { name: id },
      params: {},
      versions: [],
      ...extra,
    },
  };
}

describe('buildCanvasExecutionPlan', () => {
  const nodes: CanvasNodeRecord[] = [
    makeNode('img_done', 'ImageGenNode', {
      snapshot: { name: '角色', media_url: '/tmp/char.png' },
    }),
    makeNode('img_todo', 'ImageGenNode'),
    makeNode('grid_todo', 'SequenceGridNode'),
    makeNode('vid_todo', 'VideoGenNode', {
      params: { duration_seconds: 6 },
    }),
    makeNode('final_cut', 'FinalCutNode'),
  ];
  const edges: CanvasEdgeRecord[] = [
    { id: 'e1', source: 'img_done', target: 'img_todo' },
    { id: 'e2', source: 'img_todo', target: 'vid_todo' },
    { id: 'e3', source: 'vid_todo', target: 'final_cut' },
  ];

  it('skips completed nodes by default and summarizes image/grid/video counts', () => {
    const plan = buildCanvasExecutionPlan(nodes, edges);
    expect(plan.skippedCompletedCount).toBe(1);
    expect(plan.counts.image).toBe(1);
    expect(plan.counts.grid).toBe(1);
    expect(plan.counts.video).toBe(1);
    expect(plan.counts.videoSeconds).toBe(6);
    expect(plan.counts.finalCut).toBe(1);
    expect(plan.runnableNodeIds).not.toContain('img_done');
  });

  it('supports images_only stage to preview visuals before triggering video generation', () => {
    const plan = buildCanvasExecutionPlan(nodes, edges, { stage: 'images_only' });
    expect(plan.counts.image).toBe(1);
    expect(plan.counts.grid).toBe(1);
    expect(plan.counts.video).toBe(0);
    expect(plan.counts.finalCut).toBe(0);
    expect(plan.runnableNodeIds).toEqual(expect.arrayContaining(['img_todo', 'grid_todo']));
  });

  it('supports selected stage with downstream traversal and forceRerun', () => {
    const plan = buildCanvasExecutionPlan(nodes, edges, {
      stage: 'selected',
      selectedNodeIds: ['img_done'],
      forceRerun: true,
    });
    expect(plan.skippedCompletedCount).toBe(0);
    expect(plan.counts.image).toBe(2);
    expect(plan.counts.grid).toBe(0);
    expect(plan.counts.video).toBe(1);
  });
});

describe('extractCanvasCoverUrl', () => {
  it('prioritizes FinalCutNode poster over video thumbnail over image node', () => {
    const nodes = [
      makeNode('img1', 'ImageGenNode', { snapshot: { media_url: '/tmp/img1.png' } }),
      makeNode('vid1', 'VideoGenNode', { snapshot: { thumbnail_url: '/tmp/vid1.jpg' } }),
      makeNode('final1', 'FinalCutNode', { snapshot: { thumbnail_url: '/tmp/final.jpg' } }),
    ];
    expect(extractCanvasCoverUrl(nodes)).toBe('/tmp/final.jpg');
    expect(extractCanvasCoverUrl(nodes.slice(0, 2))).toBe('/tmp/vid1.jpg');
    expect(extractCanvasCoverUrl(nodes.slice(0, 1))).toBe('/tmp/img1.png');
    expect(extractCanvasCoverUrl([])).toBeNull();
  });
});
