import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCanvasDetail, buildCanvasSummary } from './dag';

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..', '..');

describe('Local SQLite & Cloud API Canvas Contract Alignment', () => {
  it('produces identical CanvasSummary and CanvasDetail including coverUrl', () => {
    const rawRow = {
      id: 'cv_contract_1',
      profileId: 'prof_1',
      taskId: 'task_1',
      name: '3:4 套图测试',
      isTemplate: 0,
      nodesJson: [
        {
          id: 'n1',
          type: 'ImageGenNode',
          position: { x: 0, y: 0 },
          data: { snapshot: { name: '封面', media_url: '/assets/cover.jpg' } },
        },
      ],
      edgesJson: [{ id: 'e1', source: 'n0', target: 'n1' }],
      viewportJson: { x: 10, y: 20, zoom: 1 },
      runStateJson: null,
      finalAssetId: null,
      createdAt: 1000,
      updatedAt: 2000,
    };

    const summary = buildCanvasSummary(rawRow);
    expect(summary).toEqual({
      id: 'cv_contract_1',
      profileId: 'prof_1',
      taskId: 'task_1',
      name: '3:4 套图测试',
      isTemplate: false,
      nodeCount: 1,
      edgeCount: 1,
      finalAssetId: null,
      coverUrl: '/assets/cover.jpg',
      createdAt: 1000,
      updatedAt: 2000,
    });

    const detail = buildCanvasDetail(rawRow);
    expect(detail.nodes).toHaveLength(1);
    expect(detail.edges).toHaveLength(1);
    expect(detail.isTemplate).toBe(false);
    expect(detail.viewport).toEqual({ x: 10, y: 20, zoom: 1 });
  });

  it('enforces both desktop localRepo and cloud /api/v1/canvases use shared serializers', () => {
    const localRepoSrc = readFileSync(
      join(REPO_ROOT, 'apps', 'desktop', 'src', 'main', 'production', 'canvas', 'canvasRepo.ts'),
      'utf8',
    );
    const cloudRouteSrc = readFileSync(
      join(REPO_ROOT, 'apps', 'site', 'app', 'api', 'v1', 'canvases', 'route.ts'),
      'utf8',
    );

    expect(localRepoSrc).toContain('buildCanvasSummary');
    expect(localRepoSrc).toContain('buildCanvasDetail');
    expect(cloudRouteSrc).toContain('buildCanvasSummary');
    expect(cloudRouteSrc).toContain('buildCanvasDetail');
  });

  it('enforces creations DELETE contract exists on both local and cloud layers', () => {
    const cloudCreationsSrc = readFileSync(
      join(REPO_ROOT, 'apps', 'site', 'app', 'api', 'v1', 'creations', 'route.ts'),
      'utf8',
    );
    const desktopRepoSrc = readFileSync(
      join(REPO_ROOT, 'apps', 'desktop', 'src', 'main', 'repo.ts'),
      'utf8',
    );

    expect(cloudCreationsSrc).toMatch(/export\s+async\s+function\s+DELETE\b/);
    expect(desktopRepoSrc).toContain('deleteIndependentCreations');
  });
});
