import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Bot,
  Clapperboard,
  Compass,
  Download,
  FileText,
  Film,
  FolderOpen,
  Frame,
  Grid2x2,
  Image as ImageIcon,
  Keyboard,
  LayoutGrid,
  ListTree,
  Loader2,
  Play,
  Plus,
  Scissors,
  Search,
  Send,
  Sparkles,
  StickyNote,
  Upload,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import type { Asset } from '@gravity/core';
import { fileUrl } from '@/lib/fileUrl';
import {
  CANVAS_PRESETS,
  PRESET_CATEGORY_META,
  type CanvasPresetCategory,
  type CanvasPresetItem,
} from './canvasPresets';
import { canvasStore, useCanvasSelector, type FlowCanvasNode } from './canvasStore';

export type LeftRailTab = 'nodes' | 'plaza' | 'assets' | 'add' | 'tools' | 'shortcuts';

type PlazaSubTab = 'library' | CanvasPresetCategory;
type AssetKindFilter = 'all' | 'real' | 'generated';

export interface CanvasLeftRailProps {
  onFocusNode: (nodeId: string) => void;
  onAddNode: (
    type: string,
    label: string,
    extraData?: Record<string, unknown>,
    extraStyle?: Record<string, unknown>
  ) => void;
  onImportLocalMedia: () => void;
  onAutoLayout: () => void;
  onOpenDirector: () => void;
  onOpenReelEditor: () => void;
  onRunAll: () => void;
  onSaveTemplate: () => void;
  onExportWorkflowJson?: () => void;
  onDeliverReview: () => void;
  savingTemplate?: boolean;
}

const NODE_TYPE_META: Record<string, { label: string; badgeCls: string }> = {
  ImageGenNode: { label: '生图', badgeCls: 'bg-purple-500/15 text-purple-600' },
  SequenceGridNode: { label: '四宫格', badgeCls: 'bg-indigo-500/15 text-indigo-600' },
  VideoGenNode: { label: '生视频', badgeCls: 'bg-rose-500/15 text-rose-600' },
  FinalCutNode: { label: '最终成片', badgeCls: 'bg-emerald-500/15 text-emerald-600' },
  PromptCard: { label: '提示词', badgeCls: 'bg-amber-500/15 text-amber-600' },
  AudioCard: { label: '配音', badgeCls: 'bg-cyan-500/15 text-cyan-600' },
  ImageCard: { label: '图片素材', badgeCls: 'bg-purple-500/15 text-purple-600' },
  AssetCard: { label: '资产卡', badgeCls: 'bg-purple-500/15 text-purple-600' },
  VideoCard: { label: '视频素材', badgeCls: 'bg-rose-500/15 text-rose-600' },
  GroupFrame: { label: '分区框', badgeCls: 'bg-slate-500/15 text-[var(--gc-text-secondary)]' },
  StickyNote: { label: '批注', badgeCls: 'bg-amber-500/15 text-amber-600' },
};

function toPreviewSrc(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  if (/^(https?:|data:|blob:|file:)/i.test(pathOrUrl)) return pathOrUrl;
  return fileUrl(pathOrUrl);
}

function formatDateDay(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '更早';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function CanvasLeftRail({
  onFocusNode,
  onAddNode,
  onImportLocalMedia,
  onAutoLayout,
  onOpenDirector,
  onOpenReelEditor,
  onRunAll,
  onSaveTemplate,
  onExportWorkflowJson,
  onDeliverReview,
  savingTemplate,
}: CanvasLeftRailProps) {
  const nodes = useCanvasSelector((s) => s.nodes);
  const [activeTab, setActiveTab] = useState<LeftRailTab | null>(null);
  const [nodeSearch, setNodeSearch] = useState('');
  const [plazaTab, setPlazaTab] = useState<PlazaSubTab>('style');
  const [toolSearch, setToolSearch] = useState('');

  // Asset library state (shared between 资产库 & 素材广场 -> 资产库素材)
  const [assets, setAssets] = useState<Asset[]>([]);
  const [assetsLoading, setAssetsLoading] = useState(false);
  const [assetQuery, setAssetQuery] = useState('');
  const [assetKindFilter, setAssetKindFilter] = useState<AssetKindFilter>('all');

  const containerRef = useRef<HTMLDivElement | null>(null);

  const loadAssets = useCallback(async (query: string, kind: AssetKindFilter) => {
    if (!window.gravity?.assets?.page) return;
    setAssetsLoading(true);
    try {
      const res = await window.gravity.assets.page({
        query: query.trim() || undefined,
        kind: kind === 'all' ? undefined : kind,
      });
      setAssets(res.assets ?? []);
    } catch {
      setAssets([]);
    } finally {
      setAssetsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'assets' || (activeTab === 'plaza' && plazaTab === 'library')) {
      void loadAssets(assetQuery, assetKindFilter);
    }
  }, [activeTab, plazaTab, assetQuery, assetKindFilter, loadAssets]);

  // Close popover on Escape or outside click
  useEffect(() => {
    if (!activeTab) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveTab(null);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!containerRef.current) return;
      if (!containerRef.current.contains(e.target as Node)) {
        setActiveTab(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    // 捕获阶段监听 pointerdown，避免 React Flow 画布/节点 stopPropagation 吞掉点击导致浮层关不掉
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [activeTab]);

  const toggleTab = (tab: LeftRailTab) => {
    setActiveTab((prev) => (prev === tab ? null : tab));
  };

  const filteredNodes = useMemo(() => {
    const q = nodeSearch.trim().toLowerCase();
    return nodes.filter((n) => {
      if (!q) return true;
      const name = String(n.data?.snapshot?.name || n.type || '').toLowerCase();
      const prompt = String(n.data?.params?.prompt || n.data?.text || '').toLowerCase();
      return name.includes(q) || prompt.includes(q);
    });
  }, [nodes, nodeSearch]);

  const groupedAssets = useMemo(() => {
    const map = new Map<string, Asset[]>();
    for (const item of assets) {
      const day = formatDateDay(item.createdAt);
      const list = map.get(day) ?? [];
      list.push(item);
      map.set(day, list);
    }
    return Array.from(map.entries());
  }, [assets]);

  const insertAssetToCanvas = (asset: Asset) => {
    if (asset.type === 'video' && asset.filePath) {
      onAddNode('VideoCard', asset.title || '视频素材', {
        ref_type: 'asset',
        ref_id: asset.id,
        snapshot: {
          name: asset.title || '视频素材',
          media_url: asset.filePath,
          thumbnail_url: asset.sourceMeta?.thumbnailPath || asset.sourceMeta?.thumbnailUrl || null,
        },
      });
    } else if ((asset.type === 'image' || asset.type === 'screenshot') && asset.filePath) {
      onAddNode('ImageCard', asset.title || '图片素材', {
        ref_type: 'asset',
        ref_id: asset.id,
        snapshot: {
          name: asset.title || '图片素材',
          media_url: asset.filePath,
          thumbnail_url: asset.filePath,
        },
      });
    } else {
      onAddNode('PromptCard', asset.title || '文字素材', {
        ref_type: 'asset',
        ref_id: asset.id,
        text: asset.body || asset.title || '',
        snapshot: {
          name: asset.title || '文字素材',
          prompt: asset.body || asset.title || '',
        },
      });
    }
    canvasStore.showToast(`已将「${asset.title}」加入画布`, 'success');
    setActiveTab(null);
  };

  const applyPresetToCanvas = (preset: CanvasPresetItem, mode: 'prompt' | 'generate') => {
    if (mode === 'prompt') {
      onAddNode('PromptCard', `${PRESET_CATEGORY_META[preset.category].label} · ${preset.title}`, {
        text: preset.prompt,
        snapshot: {
          name: `${PRESET_CATEGORY_META[preset.category].label} · ${preset.title}`,
          prompt: preset.prompt,
        },
      });
      canvasStore.showToast(`已将预设「${preset.title}」添加为提示词卡`, 'success');
    } else if (preset.targetKind === 'video') {
      onAddNode('VideoGenNode', `视频 · ${preset.title}`, {
        params: { prompt: preset.prompt, model: 'MiniMax-H3', duration_seconds: 6, aspect_ratio: '9:16' },
        versions: [],
      });
      canvasStore.showToast(`已套用「${preset.title}」新建生视频节点`, 'success');
    } else {
      onAddNode('ImageGenNode', `画面 · ${preset.title}`, {
        params: { prompt: preset.prompt, model: 'image-01', aspect_ratio: '9:16' },
        versions: [],
      });
      canvasStore.showToast(`已套用「${preset.title}」新建生图节点`, 'success');
    }
    setActiveTab(null);
  };

  const toolGroups = useMemo(() => {
    const groups = [
      {
        title: '创作与生成',
        items: [
          {
            id: 'director',
            label: 'AI 导演一键规划分镜',
            desc: '输入一句话自动编排 4 分区完整生产流水线',
            badge: '推荐',
            icon: Bot,
            disabled: false,
            action: () => {
              onOpenDirector();
              setActiveTab(null);
            },
          },
          {
            id: 'gen-image',
            label: '新建 AI 生图节点',
            desc: '支持参考图锁定、风格/配色/构图预设与多版本抽卡',
            icon: Sparkles,
            disabled: false,
            action: () => {
              onAddNode('ImageGenNode', '生图节点', {
                params: { prompt: '', model: 'image-01', aspect_ratio: '9:16' },
                versions: [],
              });
              setActiveTab(null);
            },
          },
          {
            id: 'gen-video',
            label: '新建 AI 生视频节点',
            desc: '支持首尾帧控制、尾帧续接与运镜/特效预设',
            icon: Film,
            disabled: false,
            action: () => {
              onAddNode('VideoGenNode', '生视频节点', {
                params: { prompt: '', model: 'MiniMax-H3', duration_seconds: 6, aspect_ratio: '9:16' },
                versions: [],
              });
              setActiveTab(null);
            },
          },
          {
            id: 'seq-grid',
            label: '新建 2×2 四宫格分镜板',
            desc: '一次生成四格连贯分镜构图',
            icon: Grid2x2,
            disabled: false,
            action: () => {
              onAddNode('SequenceGridNode', '四宫格分镜板', {
                params: { prompt: '', model: 'image-01', aspect_ratio: '16:9' },
                versions: [],
              });
              setActiveTab(null);
            },
          },
        ],
      },
      {
        title: '成片与交付',
        items: [
          {
            id: 'run-all',
            label: '全画布自动执行 DAG',
            desc: '按拓扑顺序逐层生图、生视频、合成成片',
            icon: Play,
            disabled: false,
            action: () => {
              onRunAll();
              setActiveTab(null);
            },
          },
          {
            id: 'reel-editor',
            label: '成片轻剪辑与导出',
            desc: '5 帧胶片条裁切入出点、转场、中文字幕烧录',
            icon: Scissors,
            disabled: false,
            action: () => {
              onOpenReelEditor();
              setActiveTab(null);
            },
          },
          {
            id: 'deliver-review',
            label: '送入 Gravity 审核中心',
            desc: '将已合成的最终成片投递至内容审核与发布队列',
            icon: Send,
            disabled: false,
            action: () => {
              onDeliverReview();
              setActiveTab(null);
            },
          },
        ],
      },
      {
        title: '画布编排与复用',
        items: [
          {
            id: 'auto-layout',
            label: '拓扑自动排版',
            desc: '按上下游依赖一键规整画布节点坐标',
            icon: LayoutGrid,
            disabled: false,
            action: () => {
              onAutoLayout();
              setActiveTab(null);
            },
          },
          {
            id: 'import-local',
            label: '导入本地图片 / 视频 / 音频',
            desc: '从本机挑选素材直接上画布参与创作',
            icon: Upload,
            disabled: false,
            action: () => {
              onImportLocalMedia();
              setActiveTab(null);
            },
          },
          {
            id: 'save-template',
            label: '存为可复用工作流模板',
            desc: '自动脱敏媒体路径，保存结构供后续任务复用',
            icon: BookmarkPlus,
            disabled: false,
            action: () => {
              onSaveTemplate();
              setActiveTab(null);
            },
          },
          ...(onExportWorkflowJson
            ? [
                {
                  id: 'export-workflow-json',
                  label: '导出工作流 JSON',
                  desc: '导出为 .json 便于备份或跨设备在画布中心一键导入',
                  icon: Download,
                  disabled: false,
                  action: () => {
                    onExportWorkflowJson();
                    setActiveTab(null);
                  },
                },
              ]
            : []),
        ],
      },
      {
        title: '本地 FFmpeg 专业工具箱',
        items: [
          {
            id: 'p3-title-card',
            label: '爆款标题卡 / 片头字幕渲染',
            desc: '基于本地 sharp + FFmpeg 离线生成动态片头卡并加入画布',
            badge: '离线',
            icon: Wand2,
            disabled: false,
            action: () => {
              canvasStore.openMediaTool('title-card');
              setActiveTab(null);
            },
          },
          {
            id: 'p3-video-trim',
            label: '单镜精准裁剪',
            desc: '按入出点离线裁切任意视频节点，保留原镜生成新片段',
            badge: 'FFmpeg',
            icon: Scissors,
            disabled: false,
            action: () => {
              canvasStore.openMediaTool('trim');
              setActiveTab(null);
            },
          },
          {
            id: 'p3-video-crop',
            label: '画幅比例裁切（9:16 / 16:9 / 1:1）',
            desc: '智能居中重构横竖屏画幅，适配小红书/抖音/B站',
            badge: 'FFmpeg',
            icon: Frame,
            disabled: false,
            action: () => {
              canvasStore.openMediaTool('crop');
              setActiveTab(null);
            },
          },
          {
            id: 'p3-extract-audio',
            label: '视频提取独立 MP3 音轨',
            desc: '离线分离视频音频生成独立配音/音频卡',
            badge: 'FFmpeg',
            icon: Volume2,
            disabled: false,
            action: () => {
              canvasStore.openMediaTool('extract-audio');
              setActiveTab(null);
            },
          },
        ],
      },
    ];

    const q = toolSearch.trim().toLowerCase();
    if (!q) return groups;
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (item) => item.label.toLowerCase().includes(q) || item.desc.toLowerCase().includes(q)
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [
    toolSearch,
    onOpenDirector,
    onAddNode,
    onRunAll,
    onOpenReelEditor,
    onDeliverReview,
    onAutoLayout,
    onImportLocalMedia,
    onSaveTemplate,
    onExportWorkflowJson,
  ]);

  const railButtons: Array<{
    id: LeftRailTab | 'editor';
    label: string;
    icon: typeof ListTree;
    accent?: boolean;
    onClick: () => void;
  }> = [
    { id: 'nodes', label: '节点列表', icon: ListTree, onClick: () => toggleTab('nodes') },
    { id: 'plaza', label: '素材广场', icon: Compass, onClick: () => toggleTab('plaza') },
    { id: 'assets', label: '资产库', icon: FolderOpen, onClick: () => toggleTab('assets') },
    { id: 'add', label: '添加节点', icon: Plus, accent: true, onClick: () => toggleTab('add') },
    { id: 'tools', label: '全部功能', icon: LayoutGrid, onClick: () => toggleTab('tools') },
    {
      id: 'editor',
      label: '剪辑器',
      icon: Clapperboard,
      onClick: () => {
        setActiveTab(null);
        onOpenReelEditor();
      },
    },
  ];

  const getNodePreview = (node: FlowCanvasNode): string | null => {
    const snap = node.data?.snapshot;
    return toPreviewSrc(snap?.thumbnail_url || snap?.media_url || null);
  };

  return (
    <div
      ref={containerRef}
      className="gravity-left-rail-wrap pointer-events-none absolute bottom-16 left-3.5 top-[68px] z-[120] flex items-start"
    >
      {/* Floating Studio Left Rail */}
      <nav
        aria-label="画布左侧创作轨"
        className="gravity-canvas-island pointer-events-auto flex max-h-full w-[72px] flex-col items-center justify-between gap-2 overflow-y-auto rounded-2xl py-2.5"
      >
        <div className="flex w-full flex-col items-center gap-1 px-1.5">
          {railButtons.map((btn) => {
            const Icon = btn.icon;
            const isActive = activeTab === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                aria-label={btn.label}
                aria-pressed={isActive}
                onClick={btn.onClick}
                className={`group flex w-full flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-[10px] font-medium transition-all ${
                  isActive
                    ? 'bg-[var(--primary-soft)] text-[var(--primary)] shadow-xs ring-1 ring-[var(--primary-border)]'
                    : btn.accent
                      ? 'bg-[var(--primary)] text-[var(--primary-foreground)] shadow-sm hover:opacity-90'
                      : 'text-[var(--gc-text-secondary)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]'
                }`}
              >
                <Icon className="h-[17px] w-[17px]" />
                <span className="whitespace-nowrap leading-none">{btn.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex w-full flex-col items-center gap-1 border-t border-[var(--gc-border)] px-1.5 pt-2">
          <button
            type="button"
            disabled={savingTemplate}
            onClick={onSaveTemplate}
            title="存为可复用工作流模板"
            className="flex w-full flex-col items-center gap-1 rounded-xl py-1.5 text-[10px] text-[var(--gc-muted)] transition-colors hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)] disabled:opacity-40"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            <span>存模板</span>
          </button>
          {onExportWorkflowJson && (
            <button
              type="button"
              onClick={onExportWorkflowJson}
              title="导出当前画布工作流 JSON（便于分享与备份）"
              className="flex w-full flex-col items-center gap-1 rounded-xl py-1.5 text-[10px] text-[var(--gc-muted)] transition-colors hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>导出</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => toggleTab('shortcuts')}
            title="画布快捷键"
            className={`flex w-full flex-col items-center gap-1 rounded-xl py-1.5 text-[10px] transition-colors ${
              activeTab === 'shortcuts'
                ? 'bg-[var(--primary-soft)] text-[var(--primary)]'
                : 'text-[var(--gc-muted)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]'
            }`}
          >
            <Keyboard className="h-3.5 w-3.5" />
            <span>快捷键</span>
          </button>
        </div>
      </nav>

      {/* Floating Rounded Popover beside Left Rail */}
      {activeTab && (
        <aside
          role="dialog"
          aria-label={
            activeTab === 'nodes'
              ? '节点列表面板'
              : activeTab === 'plaza'
                ? '素材广场面板'
                : activeTab === 'assets'
                  ? '资产库面板'
                  : activeTab === 'add'
                    ? '添加节点面板'
                    : activeTab === 'tools'
                      ? '全部功能面板'
                      : '快捷键面板'
          }
          className={`gravity-left-popover gravity-canvas-panel pointer-events-auto ml-2.5 flex max-h-full flex-col overflow-hidden rounded-2xl ${
            activeTab === 'add'
              ? 'w-[244px]'
              : activeTab === 'plaza' || activeTab === 'assets'
                ? 'w-[372px]'
                : activeTab === 'tools'
                  ? 'w-[356px]'
                  : 'w-[316px]'
          }`}
        >
          {/* Popover Header */}
          <header className="flex shrink-0 items-center justify-between border-b border-[var(--gc-border)] px-3.5 py-2.5">
            <span className="text-xs font-semibold text-[var(--gc-text)]">
              {activeTab === 'nodes' && `节点列表 (${nodes.length})`}
              {activeTab === 'plaza' && '素材广场'}
              {activeTab === 'assets' && '本地资产库'}
              {activeTab === 'add' && '添加节点'}
              {activeTab === 'tools' && '全部功能'}
              {activeTab === 'shortcuts' && '快捷键速查'}
            </span>
            <div className="flex items-center gap-1">
              {activeTab === 'nodes' && (
                <button
                  type="button"
                  onClick={() => {
                    onAutoLayout();
                    setActiveTab(null);
                  }}
                  className="rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-2 py-1 text-[10px] font-medium text-[var(--gc-text-secondary)] hover:border-[var(--primary)] hover:text-[var(--primary)]"
                >
                  自动排版
                </button>
              )}
              {activeTab === 'assets' && (
                <button
                  type="button"
                  onClick={() => {
                    onImportLocalMedia();
                    setActiveTab(null);
                  }}
                  className="flex items-center gap-1 rounded-lg bg-[var(--primary-soft)] px-2 py-1 text-[10px] font-medium text-[var(--accent-foreground)] hover:opacity-90"
                >
                  <Upload className="h-3 w-3" />
                  导入本地
                </button>
              )}
              <button
                type="button"
                aria-label="关闭面板"
                onClick={() => setActiveTab(null)}
                className="rounded-lg p-1 text-[var(--gc-muted)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </header>

          {/* 1. 节点列表 */}
          {activeTab === 'nodes' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="border-b border-[var(--gc-border)] p-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--gc-muted)]" />
                  <input
                    value={nodeSearch}
                    onChange={(e) => setNodeSearch(e.target.value)}
                    placeholder="搜索节点标题或提示词…"
                    className="gravity-canvas-field w-full py-1.5 pl-8 pr-2.5 text-xs"
                  />
                </div>
              </div>
              <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
                {filteredNodes.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[var(--gc-muted)]">
                    {nodes.length === 0 ? '画布还没有节点，点击「添加节点」或右侧 AI 导演起步' : '没有匹配的节点'}
                  </div>
                ) : (
                  filteredNodes.map((n) => {
                    const meta = NODE_TYPE_META[String(n.type)] ?? {
                      label: String(n.type || '节点'),
                      badgeCls: 'bg-[var(--gc-card-soft)] text-[var(--gc-muted)]',
                    };
                    const thumb = getNodePreview(n);
                    const verCount = n.data?.versions?.length ?? 0;
                    const dur = n.data?.snapshot?.duration;
                    const isBusy = n.data?.task?.status === 'running' || n.data?.task?.status === 'queued';
                    return (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          onFocusNode(n.id);
                          setActiveTab(null);
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-xl border p-2 text-left transition-colors ${
                          n.selected
                            ? 'border-[var(--primary)] bg-[var(--primary-soft)]/60'
                            : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] hover:border-[var(--primary)]/50'
                        }`}
                      >
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--gc-media-bg)]">
                          {thumb ? (
                            <img src={thumb} alt="" className="h-full w-full object-cover" />
                          ) : n.type === 'VideoGenNode' || n.type === 'VideoCard' ? (
                            <Film className="h-4 w-4 text-rose-500" />
                          ) : n.type === 'AudioCard' ? (
                            <Volume2 className="h-4 w-4 text-cyan-600" />
                          ) : n.type === 'FinalCutNode' ? (
                            <Clapperboard className="h-4 w-4 text-emerald-600" />
                          ) : n.type === 'PromptCard' ? (
                            <FileText className="h-4 w-4 text-amber-500" />
                          ) : (
                            <ImageIcon className="h-4 w-4 text-purple-500" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium text-[var(--gc-text)]">
                              {n.data?.snapshot?.name || meta.label}
                            </span>
                            {isBusy && <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--primary)]" />}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <span className={`rounded px-1.5 py-0.5 text-[9px] font-medium ${meta.badgeCls}`}>
                              {meta.label}
                            </span>
                            {verCount > 0 && (
                              <span className="text-[10px] text-[var(--gc-muted)]">V{verCount}</span>
                            )}
                            {typeof dur === 'number' && (
                              <span className="text-[10px] text-[var(--gc-muted)]">{dur}s</span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* 2. 素材广场（6 标签：资产库素材 | 风格 | 配色 | 构图 | 节奏 | 特效） */}
          {activeTab === 'plaza' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--gc-border)] px-2.5 py-2">
                {(
                  [
                    { id: 'library', label: '资产库素材' },
                    { id: 'style', label: '风格' },
                    { id: 'palette', label: '配色' },
                    { id: 'composition', label: '构图' },
                    { id: 'rhythm', label: '节奏' },
                    { id: 'effect', label: '特效' },
                  ] as Array<{ id: PlazaSubTab; label: string }>
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setPlazaTab(t.id)}
                    className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      plazaTab === t.id
                        ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                        : 'bg-[var(--gc-card-soft)] text-[var(--gc-text-secondary)] hover:bg-[var(--gc-hover)]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex-1 overflow-y-auto p-3">
                {plazaTab === 'library' ? (
                  assetsLoading ? (
                    <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--gc-muted)]">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      加载本地素材库…
                    </div>
                  ) : assets.length === 0 ? (
                    <div className="space-y-2 py-10 text-center text-xs text-[var(--gc-muted)]">
                      <div>本地资产库暂无素材</div>
                      <button
                        type="button"
                        onClick={() => {
                          onImportLocalMedia();
                          setActiveTab(null);
                        }}
                        className="rounded-lg bg-[var(--primary-soft)] px-3 py-1.5 text-[11px] font-medium text-[var(--accent-foreground)]"
                      >
                        导入本地文件到画布
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {assets.slice(0, 24).map((asset) => {
                        const thumb = toPreviewSrc(
                          asset.type === 'video'
                            ? asset.sourceMeta?.thumbnailPath || asset.sourceMeta?.thumbnailUrl
                            : asset.filePath
                        );
                        return (
                          <button
                            key={asset.id}
                            type="button"
                            onClick={() => insertAssetToCanvas(asset)}
                            className="group overflow-hidden rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-left transition-colors hover:border-[var(--primary)]"
                          >
                            <div className="flex h-20 w-full items-center justify-center overflow-hidden bg-[var(--gc-media-bg)]">
                              {thumb ? (
                                <img src={thumb} alt={asset.title} className="h-full w-full object-cover" />
                              ) : asset.type === 'video' ? (
                                <Film className="h-5 w-5 text-rose-500/70" />
                              ) : (
                                <FileText className="h-5 w-5 text-amber-500/70" />
                              )}
                            </div>
                            <div className="p-2">
                              <div className="truncate text-[11px] font-medium text-[var(--gc-text)]">
                                {asset.title}
                              </div>
                              <div className="mt-0.5 text-[9px] text-[var(--gc-muted)]">
                                {asset.kind === 'generated' ? 'AI 生成' : '本地素材'} · 点击上画布
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <div className="space-y-2.5">
                    {CANVAS_PRESETS.filter((p) => p.category === plazaTab).map((preset) => (
                      <div
                        key={preset.id}
                        className="overflow-hidden rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] transition-colors hover:border-[var(--primary)]/60"
                      >
                        <div
                          className="flex h-16 items-end justify-between p-2.5 text-white"
                          style={{ background: preset.gradient }}
                        >
                          <span className="text-xs font-semibold drop-shadow">{preset.title}</span>
                          <span className="rounded-full bg-black/35 px-2 py-0.5 text-[9px] font-medium backdrop-blur-sm">
                            {preset.badge}
                          </span>
                        </div>
                        <div className="space-y-2 p-2.5">
                          <p className="text-[11px] leading-relaxed text-[var(--gc-text-secondary)]">
                            {preset.subtitle}
                          </p>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => applyPresetToCanvas(preset, 'generate')}
                              className="flex-1 rounded-lg bg-[var(--primary)] py-1.5 text-[11px] font-medium text-[var(--primary-foreground)] hover:opacity-90"
                            >
                              直接套用生成
                            </button>
                            <button
                              type="button"
                              onClick={() => applyPresetToCanvas(preset, 'prompt')}
                              className="rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--gc-text)] hover:border-[var(--primary)]"
                            >
                              加入画布
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3. 资产库（直连 window.gravity.assets.page） */}
          {activeTab === 'assets' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="space-y-2 border-b border-[var(--gc-border)] p-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--gc-muted)]" />
                  <input
                    value={assetQuery}
                    onChange={(e) => setAssetQuery(e.target.value)}
                    placeholder="按名称、标签检索资产库…"
                    className="gravity-canvas-field w-full py-1.5 pl-8 pr-2.5 text-xs"
                  />
                </div>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'all', label: '全部' },
                      { id: 'real', label: '我上传的' },
                      { id: 'generated', label: 'AI 生成' },
                    ] as Array<{ id: AssetKindFilter; label: string }>
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setAssetKindFilter(f.id)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        assetKindFilter === f.id
                          ? 'bg-[var(--primary-soft)] text-[var(--accent-foreground)] ring-1 ring-[var(--primary-border)]'
                          : 'text-[var(--gc-text-secondary)] hover:bg-[var(--gc-hover)]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto p-3">
                {assetsLoading ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--gc-muted)]">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    正在读取资产库…
                  </div>
                ) : groupedAssets.length === 0 ? (
                  <div className="space-y-2 py-12 text-center text-xs text-[var(--gc-muted)]">
                    <FolderOpen className="mx-auto h-7 w-7 opacity-45" />
                    <div>暂无匹配的资产记录</div>
                    <button
                      type="button"
                      onClick={() => {
                        onImportLocalMedia();
                        setActiveTab(null);
                      }}
                      className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-[11px] font-medium text-[var(--primary-foreground)]"
                    >
                      从电脑导入素材
                    </button>
                  </div>
                ) : (
                  groupedAssets.map(([day, list]) => (
                    <section key={day} className="space-y-1.5">
                      <div className="text-[10px] font-semibold tracking-wide text-[var(--gc-muted)]">
                        {day} ({list.length})
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {list.map((asset) => {
                          const thumb = toPreviewSrc(
                            asset.type === 'video'
                              ? asset.sourceMeta?.thumbnailPath || asset.sourceMeta?.thumbnailUrl
                              : asset.filePath
                          );
                          return (
                            <button
                              key={asset.id}
                              type="button"
                              onClick={() => insertAssetToCanvas(asset)}
                              className="overflow-hidden rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-left transition-colors hover:border-[var(--primary)]"
                            >
                              <div className="relative flex h-20 w-full items-center justify-center overflow-hidden bg-[var(--gc-media-bg)]">
                                {thumb ? (
                                  <img src={thumb} alt={asset.title} className="h-full w-full object-cover" />
                                ) : asset.type === 'video' ? (
                                  <Film className="h-5 w-5 text-rose-500/70" />
                                ) : (
                                  <FileText className="h-5 w-5 text-amber-500/70" />
                                )}
                                <span className="absolute right-1 top-1 rounded bg-black/55 px-1.5 py-0.5 text-[9px] text-white">
                                  {asset.type === 'video'
                                    ? '视频'
                                    : asset.type === 'image' || asset.type === 'screenshot'
                                      ? '图片'
                                      : '文本'}
                                </span>
                              </div>
                              <div className="truncate px-2 py-1.5 text-[11px] font-medium text-[var(--gc-text)]">
                                {asset.title}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 4. 添加节点（LibTV 图标方块纵向菜单） */}
          {activeTab === 'add' && (
            <div className="space-y-1 overflow-y-auto p-2.5">
              {[
                {
                  id: 'add-text',
                  label: '文本',
                  sub: '提示词 / 风格设定卡',
                  icon: FileText,
                  iconCls: 'text-amber-500',
                  onClick: () => {
                    onAddNode('PromptCard', '提示词卡片', { text: '' });
                    setActiveTab(null);
                  },
                },
                {
                  id: 'add-script',
                  label: '脚本',
                  sub: '新建分镜脚本卡 / 一键拆镜',
                  icon: Bot,
                  iconCls: 'text-[var(--primary)]',
                  badge: 'AI',
                  onClick: () => {
                    onAddNode('PromptCard', '分镜脚本', {
                      ref_type: 'script',
                      text: '',
                    });
                    onOpenDirector();
                    setActiveTab(null);
                  },
                },
                {
                  id: 'add-image',
                  label: '图片',
                  sub: '上传参考图或 AI 生图',
                  icon: ImageIcon,
                  iconCls: 'text-purple-500',
                  onClick: () => {
                    onAddNode('ImageGenNode', '生图节点', {
                      params: { prompt: '', model: 'image-01', aspect_ratio: '9:16' },
                      versions: [],
                    });
                    setActiveTab(null);
                  },
                },
                {
                  id: 'add-video',
                  label: '视频',
                  sub: '首尾帧控镜 AI 生视频',
                  icon: Film,
                  iconCls: 'text-rose-500',
                  onClick: () => {
                    onAddNode('VideoGenNode', '生视频节点', {
                      params: { prompt: '', model: 'MiniMax-H3', duration_seconds: 6, aspect_ratio: '9:16' },
                      versions: [],
                    });
                    setActiveTab(null);
                  },
                },
                {
                  id: 'add-grid',
                  label: '四宫格分镜',
                  sub: '2×2 连续分镜视觉板',
                  icon: Grid2x2,
                  iconCls: 'text-indigo-500',
                  badge: 'NEW',
                  onClick: () => {
                    onAddNode('SequenceGridNode', '四宫格分镜板', {
                      params: { prompt: '', model: 'image-01', aspect_ratio: '16:9' },
                      versions: [],
                    });
                    setActiveTab(null);
                  },
                },
                {
                  id: 'add-final',
                  label: '剪辑器',
                  sub: '多镜串联与最终成片交付',
                  icon: Clapperboard,
                  iconCls: 'text-emerald-600',
                  onClick: () => {
                    onAddNode('FinalCutNode', '最终成片交付', {
                      params: { aspect_ratio: 'auto', transition: 'dissolve' },
                      versions: [],
                    });
                    setActiveTab(null);
                  },
                },
                {
                  id: 'add-audio',
                  label: '音频',
                  sub: 'AI 配音 / 旁白与字幕卡',
                  icon: Volume2,
                  iconCls: 'text-cyan-600',
                  onClick: () => {
                    onAddNode('AudioCard', '配音 / 音频卡', { text: '' });
                    setActiveTab(null);
                  },
                },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={item.onClick}
                    className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-[var(--gc-hover)]"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)]">
                      <Icon className={`h-4 w-4 ${item.iconCls}`} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-medium text-[var(--gc-text)]">{item.label}</span>
                        {item.badge && (
                          <span className="rounded bg-[var(--primary-soft)] px-1.5 py-0.5 text-[9px] font-semibold text-[var(--primary)]">
                            {item.badge}
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[10px] text-[var(--gc-muted)]">{item.sub}</div>
                    </div>
                  </button>
                );
              })}

              <div className="my-1.5 h-px bg-[var(--gc-border)]" />

              {[
                {
                  id: 'add-upload',
                  label: '导入本地素材',
                  icon: Upload,
                  onClick: () => {
                    onImportLocalMedia();
                    setActiveTab(null);
                  },
                },
                {
                  id: 'add-group',
                  label: '分区框',
                  icon: Frame,
                  onClick: () => {
                    onAddNode('GroupFrame', '新建分区', { tone: 'purple' }, { width: 520, height: 380 });
                    setActiveTab(null);
                  },
                },
                {
                  id: 'add-sticky',
                  label: '导演批注',
                  icon: StickyNote,
                  onClick: () => {
                    onAddNode('StickyNote', '导演批注', { tone: 'amber', text: '' });
                    setActiveTab(null);
                  },
                },
              ].map((extra) => {
                const Icon = extra.icon;
                return (
                  <button
                    key={extra.id}
                    type="button"
                    onClick={extra.onClick}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-xs text-[var(--gc-text-secondary)] transition-colors hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{extra.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* 5. 全部功能 */}
          {activeTab === 'tools' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="border-b border-[var(--gc-border)] p-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--gc-muted)]" />
                  <input
                    value={toolSearch}
                    onChange={(e) => setToolSearch(e.target.value)}
                    placeholder="搜索画布工具与动作…"
                    className="gravity-canvas-field w-full py-1.5 pl-8 pr-2.5 text-xs"
                  />
                </div>
              </div>
              <div className="flex-1 space-y-3.5 overflow-y-auto p-3">
                {toolGroups.map((group) => (
                  <section key={group.title} className="space-y-1.5">
                    <div className="text-[10px] font-semibold text-[var(--gc-muted)]">{group.title}</div>
                    <div className="space-y-1">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={item.disabled}
                            onClick={item.action}
                            className="flex w-full items-start gap-2.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] p-2.5 text-left transition-colors hover:border-[var(--primary)]/60 disabled:cursor-not-allowed disabled:opacity-55"
                          >
                            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--gc-card-bg)] text-[var(--primary)]">
                              <Icon className="h-3.5 w-3.5" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-medium text-[var(--gc-text)]">{item.label}</span>
                                {'badge' in item && item.badge && (
                                  <span className="rounded bg-[var(--primary-soft)] px-1.5 py-0.5 text-[9px] font-medium text-[var(--accent-foreground)]">
                                    {item.badge}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[10px] leading-relaxed text-[var(--gc-muted)]">
                                {item.desc}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            </div>
          )}

          {/* 6. 快捷键速查 */}
          {activeTab === 'shortcuts' && (
            <div className="space-y-2 p-3 text-xs">
              {[
                { key: 'Cmd / Ctrl + Z', desc: '撤销上一步操作' },
                { key: 'Cmd / Ctrl + Shift + Z', desc: '重做操作' },
                { key: 'Cmd / Ctrl + D', desc: '复制当前选中节点' },
                { key: 'Backspace / Delete', desc: '删除选中节点或连线' },
                { key: '点击节点', desc: '展开底部 LibTV 悬浮创作栏' },
                { key: '右键节点', desc: '局部向下游重跑 / 单跑节点' },
                { key: '滚轮 / 双指', desc: '缩放与平移无限画布' },
              ].map((s) => (
                <div
                  key={s.key}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-2.5 py-1.5"
                >
                  <span className="text-[11px] text-[var(--gc-text-secondary)]">{s.desc}</span>
                  <kbd className="shrink-0 rounded border border-[var(--gc-border-strong)] bg-[var(--gc-card-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--gc-text)]">
                    {s.key}
                  </kbd>
                </div>
              ))}
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
