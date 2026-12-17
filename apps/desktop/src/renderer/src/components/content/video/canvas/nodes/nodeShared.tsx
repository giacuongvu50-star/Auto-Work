import { useMemo } from 'react';
import {
  getNodeImageUrl,
  resolveUpstreamInputs,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
} from '@gravity/core';
import { fileUrl } from '@/lib/fileUrl';
import {
  CANVAS_PRESETS,
  PRESET_CATEGORY_META,
  type CanvasPresetCategory,
} from '../canvasPresets';
import { useCanvasSelector, type FlowCanvasNode } from '../canvasStore';

export function toPreviewSrc(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  if (/^(https?:|data:|blob:|file:)/i.test(pathOrUrl)) return pathOrUrl;
  return fileUrl(pathOrUrl);
}

export function useUpstream(nodeId: string) {
  const nodes = useCanvasSelector((s) => s.nodes);
  const edges = useCanvasSelector((s) => s.edges);
  return useMemo(
    () =>
      resolveUpstreamInputs(
        nodeId,
        nodes as unknown as CanvasNodeRecord[],
        edges as unknown as CanvasEdgeRecord[]
      ),
    [nodeId, nodes, edges]
  );
}

export function useIsSingleSelected(selected: boolean | undefined): boolean {
  const selectedCount = useCanvasSelector((s) => s.nodes.filter((n) => n.selected).length);
  return Boolean(selected && selectedCount === 1);
}

export function useCanvasImageSources(excludeId: string) {
  const nodes = useCanvasSelector((s) => s.nodes);
  return useMemo(
    () =>
      nodes
        .filter((n) => n.id !== excludeId)
        .map((n) => ({
          node: n,
          imgUrl: getNodeImageUrl(n as unknown as CanvasNodeRecord),
        }))
        .filter((item): item is { node: FlowCanvasNode; imgUrl: string } => Boolean(item.imgUrl)),
    [nodes, excludeId]
  );
}

export function PresetPillBar({
  categories,
  activeCat,
  onToggle,
  onPickPreset,
}: {
  categories: CanvasPresetCategory[];
  activeCat: CanvasPresetCategory | null;
  onToggle: (cat: CanvasPresetCategory) => void;
  onPickPreset: (prompt: string, title: string) => void;
}) {
  return (
    <div className="relative">
      <div className="grid grid-cols-3 gap-1.5">
        {categories.map((cat) => {
          const meta = PRESET_CATEGORY_META[cat];
          const isOpen = activeCat === cat;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => onToggle(cat)}
              className={`flex items-center gap-2 rounded-xl border px-2 py-1.5 text-left transition-all ${
                isOpen
                  ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--accent-foreground)]'
                  : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-text)] hover:border-[var(--primary)]/50'
              }`}
            >
              <span
                className="h-5 w-7 shrink-0 rounded-md shadow-inner"
                style={{ background: meta.iconGradient }}
              />
              <span className="truncate text-[11px] font-medium">{meta.label}</span>
            </button>
          );
        })}
      </div>

      {activeCat && (
        <div className="gravity-libtv-subpopover is-floating gravity-canvas-panel rounded-2xl p-2.5">
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--gc-text)]">
              选择{PRESET_CATEGORY_META[activeCat].label}预设
            </span>
            <span className="text-[10px] text-[var(--gc-muted)]">点击自动写入提示词</span>
          </div>
          <div className="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto">
            {CANVAS_PRESETS.filter((p) => p.category === activeCat).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => onPickPreset(preset.prompt, preset.title)}
                className="group overflow-hidden rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-left transition-colors hover:border-[var(--primary)]"
              >
                <div className="h-9 w-full" style={{ background: preset.gradient }} />
                <div className="p-1.5">
                  <div className="truncate text-[11px] font-medium text-[var(--gc-text)]">
                    {preset.title}
                  </div>
                  <div className="truncate text-[9px] text-[var(--gc-muted)]">{preset.subtitle}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
