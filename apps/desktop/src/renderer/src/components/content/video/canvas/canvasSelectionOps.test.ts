import { beforeEach, describe, expect, it } from 'vitest';
import { cloneSubgraph, computeAlignedPositions } from './canvasSelectionOps';
import { canvasStore, type FlowCanvasEdge, type FlowCanvasNode } from './canvasStore';

function makeNode(id: string, x: number, y: number, type = 'ImageGenNode', selected = false): FlowCanvasNode {
  return {
    id,
    type,
    position: { x, y },
    selected,
    data: { snapshot: { name: id }, params: { prompt: `prompt-${id}` } },
  };
}

function makeEdge(id: string, source: string, target: string): FlowCanvasEdge {
  return {
    id,
    source,
    target,
    sourceHandle: 'image',
    targetHandle: 'first_frame',
    data: { role: 'first_frame' },
  };
}

describe('canvasSelectionOps', () => {
  it('cloneSubgraph preserves internal edges and drops external edges', () => {
    const n1 = makeNode('n1', 100, 100, 'ImageGenNode', true);
    const n2 = makeNode('n2', 400, 120, 'VideoGenNode', true);
    const edges = [makeEdge('e12', 'n1', 'n2'), makeEdge('e23', 'n2', 'n3')];

    const res = cloneSubgraph([n1, n2], edges, { x: 60, y: 40 });
    expect(res.nodes).toHaveLength(2);
    expect(res.nodes[0].id).not.toBe('n1');
    expect(res.nodes[1].id).not.toBe('n2');
    expect(res.nodes[0].position).toEqual({ x: 160, y: 140 });
    expect(res.nodes[1].position).toEqual({ x: 460, y: 160 });
    expect(res.nodes.every((n) => n.selected)).toBe(true);

    // Only internal n1->n2 edge is cloned and remapped
    expect(res.edges).toHaveLength(1);
    expect(res.edges[0].source).toBe(res.nodes[0].id);
    expect(res.edges[0].target).toBe(res.nodes[1].id);
    expect(res.edges[0].id).not.toBe('e12');
  });

  it('computeAlignedPositions aligns left/top and distributes horizontally/vertically', () => {
    const a = makeNode('a', 100, 50);
    const b = makeNode('b', 180, 200);
    const c = makeNode('c', 500, 350);

    const left = computeAlignedPositions([a, b, c], 'left');
    expect(left.has('a')).toBe(false);
    expect(left.get('b')).toEqual({ x: 100, y: 200 });
    expect(left.get('c')).toEqual({ x: 100, y: 350 });

    const top = computeAlignedPositions([a, b, c], 'top');
    expect(top.has('a')).toBe(false);
    expect(top.get('b')).toEqual({ x: 180, y: 50 });
    expect(top.get('c')).toEqual({ x: 500, y: 50 });

    const distH = computeAlignedPositions([a, b, c], 'distribute-h');
    expect(distH.get('b')).toEqual({ x: 300, y: 200 });

    const distV = computeAlignedPositions([a, b, c], 'distribute-v');
    // 50..350 midpoint is 200 (already 200), so no movement needed
    expect(distV.size).toBe(0);

    const shifted = computeAlignedPositions([a, makeNode('b', 180, 120), c], 'distribute-v');
    expect(shifted.get('b')).toEqual({ x: 180, y: 200 });
  });
});

describe('canvasStore multi-node ops + undo/redo', () => {
  beforeEach(() => {
    canvasStore.reset();
    canvasStore.hydrate({
      id: 'c-test',
      profileId: 'p-1',
      taskId: null,
      name: '测试画布',
      nodes: [
        makeNode('n1', 100, 100),
        makeNode('n2', 260, 220, 'VideoGenNode'),
        makeNode('n3', 600, 340, 'FinalCutNode'),
        makeNode('g1', 50, 50, 'GroupFrame'),
      ] as never,
      edges: [makeEdge('e12', 'n1', 'n2'), makeEdge('e23', 'n2', 'n3')] as never,
      viewport: null,
      runState: null,
      isTemplate: false,
      finalAssetId: null,
      createdAt: 1,
      updatedAt: 1,
    });
  });

  it('selectAllNodes ignores GroupFrame and clearSelection deselects all', () => {
    expect(canvasStore.selectAllNodes()).toBe(3);
    const st = canvasStore.getState();
    expect(st.nodes.filter((n) => n.selected).map((n) => n.id)).toEqual(['n1', 'n2', 'n3']);
    expect(st.nodes.find((n) => n.id === 'g1')?.selected).toBe(false);

    canvasStore.clearSelection();
    expect(canvasStore.getState().nodes.some((n) => n.selected)).toBe(false);
  });

  it('copy + paste preserves internal edges and supports undo/redo', () => {
    canvasStore.onNodesChange([
      { id: 'n1', type: 'select', selected: true },
      { id: 'n2', type: 'select', selected: true },
    ]);
    expect(canvasStore.copySelectedNodes()).toBe(2);
    expect(canvasStore.pasteClipboard()).toBe(2);

    let st = canvasStore.getState();
    expect(st.nodes).toHaveLength(6);
    expect(st.edges).toHaveLength(3);
    expect(st.nodes.filter((n) => n.selected)).toHaveLength(2);

    // Undo removes pasted nodes and edge
    canvasStore.undo();
    st = canvasStore.getState();
    expect(st.nodes).toHaveLength(4);
    expect(st.edges).toHaveLength(2);

    // Redo restores pasted subgraph
    canvasStore.redo();
    st = canvasStore.getState();
    expect(st.nodes).toHaveLength(6);
    expect(st.edges).toHaveLength(3);
  });

  it('alignSelectedNodes pushes history and undo restores positions', () => {
    canvasStore.selectAllNodes();
    expect(canvasStore.alignSelectedNodes('left')).toBe(2);
    expect(canvasStore.getState().nodes.find((n) => n.id === 'n2')?.position.x).toBe(100);
    expect(canvasStore.getState().nodes.find((n) => n.id === 'n3')?.position.x).toBe(100);

    canvasStore.undo();
    expect(canvasStore.getState().nodes.find((n) => n.id === 'n2')?.position.x).toBe(260);
    expect(canvasStore.getState().nodes.find((n) => n.id === 'n3')?.position.x).toBe(600);
  });
});
