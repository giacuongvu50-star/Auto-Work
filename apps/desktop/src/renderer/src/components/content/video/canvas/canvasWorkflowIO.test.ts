import { describe, expect, it } from 'vitest';
import type { CanvasEdgeRecord, CanvasNodeRecord } from '@gravity/core';
import {
  buildCanvasWorkflowExportJson,
  buildReelSrtContent,
  filterCanvasNodesForSearch,
  formatSrtTimestamp,
  parseCanvasWorkflowImportJson,
} from './canvasWorkflowIO';

describe('canvasWorkflowIO - SRT subtitles', () => {
  it('formats standard HH:MM:SS,mmm timestamps', () => {
    expect(formatSrtTimestamp(0)).toBe('00:00:00,000');
    expect(formatSrtTimestamp(3.456)).toBe('00:00:03,456');
    expect(formatSrtTimestamp(3661.2)).toBe('01:01:01,200');
  });

  it('builds sequential SRT entries accounting for trim and xfade overlap', () => {
    const srt = buildReelSrtContent(
      [
        { trimStart: 0.5, trimEnd: 3.5, subtitleText: '第一镜开场引入' },
        { trimStart: 0, trimEnd: 2.0, subtitleText: '   ' },
        { trimStart: 0, trimEnd: 3.0, subtitleText: '第三镜高光收尾' },
      ],
      'dissolve',
      0.5
    );
    expect(srt).toContain('1\n00:00:00,000 --> 00:00:02,750\n第一镜开场引入');
    // Second clip starts at 3.0 - 0.5 = 2.5, ends at 4.5; third starts at 4.5 - 0.5 = 4.0, ends at 7.0
    expect(srt).toContain('2\n00:00:04,000 --> 00:00:07,000\n第三镜高光收尾');
  });

  it('returns empty string when no clip has subtitle text', () => {
    expect(buildReelSrtContent([{ trimStart: 0, trimEnd: 3, subtitleText: '' }], 'none', 0.45)).toBe('');
  });
});

describe('canvasWorkflowIO - workflow JSON import/export', () => {
  it('round-trips workflow JSON, resets transient running tasks, and strips dangling edges', () => {
    const nodes: CanvasNodeRecord[] = [
      {
        id: 'n1',
        type: 'ImageGenNode',
        position: { x: 100.4, y: 200.6 },
        data: {
          snapshot: { name: '镜 1 首帧' },
          params: { prompt: '清晨手冲咖啡特写' },
          task: { status: 'running', progress: 60 },
        },
      },
      {
        id: 'n2',
        type: 'VideoGenNode',
        position: { x: 460, y: 200 },
        data: {
          snapshot: { name: '镜 1 视频' },
          params: { subtitle: '清晨一杯冰美式' },
          task: { status: 'completed', progress: 100 },
        },
      },
    ];
    const edges: CanvasEdgeRecord[] = [
      { id: 'e1', source: 'n1', target: 'n2' },
      { id: 'e-dangling', source: 'n1', target: 'ghost-node' },
    ];

    const json = buildCanvasWorkflowExportJson({
      name: '冷萃咖啡种草',
      nodes,
      edges,
      viewport: { x: 10, y: 20, zoom: 0.85 },
    });
    const parsed = parseCanvasWorkflowImportJson(json, 'fallback');

    expect(parsed.name).toBe('冷萃咖啡种草');
    expect(parsed.nodes).toHaveLength(2);
    expect(parsed.nodes[0].data?.task?.status).toBe('idle');
    expect(parsed.nodes[1].data?.task?.status).toBe('completed');
    expect(parsed.edges).toHaveLength(1);
    expect(parsed.edges[0].id).toBe('e1');
    expect(parsed.viewport).toEqual({ x: 10, y: 20, zoom: 0.85 });
  });

  it('throws friendly Chinese errors on malformed or unsupported JSON', () => {
    expect(() => parseCanvasWorkflowImportJson('{bad json')).toThrow('JSON 格式无效');
    expect(() => parseCanvasWorkflowImportJson(JSON.stringify({ format: 'other', nodes: [] }))).toThrow('不支持的工作流格式');
    expect(() => parseCanvasWorkflowImportJson(JSON.stringify({ format: 'gravity-canvas-workflow', nodes: [] }))).toThrow('没有任何节点');
  });
});

describe('canvasWorkflowIO - node search', () => {
  const nodes: CanvasNodeRecord[] = [
    {
      id: 'grp-1',
      type: 'GroupFrame',
      position: { x: 0, y: 0 },
      data: { snapshot: { name: '分镜区' } },
    },
    {
      id: 'img-1',
      type: 'ImageGenNode',
      position: { x: 10, y: 10 },
      data: {
        snapshot: { name: '开场画面' },
        params: { prompt: '清晨冷萃咖啡落冰特写' },
        task: { status: 'failed' },
      },
    },
    {
      id: 'vid-1',
      type: 'VideoGenNode',
      position: { x: 300, y: 10 },
      data: {
        snapshot: { name: '镜 1 视频' },
        params: { subtitle: '一口清醒' },
        task: { status: 'completed' },
      },
    },
  ];

  it('filters by name, prompt, Chinese type label, and status while skipping GroupFrame', () => {
    expect(filterCanvasNodesForSearch(nodes, '').map((n) => n.id)).toEqual(['img-1', 'vid-1']);
    expect(filterCanvasNodesForSearch(nodes, '落冰').map((n) => n.id)).toEqual(['img-1']);
    expect(filterCanvasNodesForSearch(nodes, '失败').map((n) => n.id)).toEqual(['img-1']);
    expect(filterCanvasNodesForSearch(nodes, '视频').map((n) => n.id)).toEqual(['vid-1']);
  });
});
