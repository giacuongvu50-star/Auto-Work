import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Asset, Channel, ContentVariant } from '@gravity/core';
import { CHANNEL_LABELS } from '@gravity/core';
import { ChevronLeft, ChevronRight, Film, Image, Maximize2, X } from 'lucide-react';
import ChannelIcon from '@/components/layout/ChannelIcon';
import OpenInPlayer from '@/components/content/generation/OpenInPlayer';
import { fileUrl, PLACEHOLDER_TAG } from '@/lib/fileUrl';
import ZhihuArticle, { type ZhihuImages } from '@/components/publish/ZhihuArticle';

function extractAssetPosterPath(asset: Asset | undefined): string | null {
  if (!asset) return null;
  const posterTag = (asset.tags ?? []).find((t) => t.startsWith('poster:'));
  return posterTag ? posterTag.slice('poster:'.length) : null;
}

function isUsableMediaAsset(asset: Asset): boolean {
  return Boolean(
    asset.filePath &&
      !asset.deletedAt &&
      ['image', 'screenshot', 'video'].includes(asset.type) &&
      !(asset.tags ?? []).includes(PLACEHOLDER_TAG)
  );
}

/** Preview actual associated assets (supports single cover, video, and multi-image carousels). */
export default function ContentDocument({
  channel,
  variant,
  assetIds,
  compact = false,
  articleImages,
  onArticleImagesChange,
  onCreateImage,
  onCreateCover,
  onResolvedMedia,
}: {
  channel: Channel;
  variant: ContentVariant;
  assetIds: string[];
  compact?: boolean;
  articleImages?: ZhihuImages;
  onArticleImagesChange?: (images: ZhihuImages) => void;
  onCreateImage?: (index: number, label: string) => void;
  onCreateCover?: () => void;
  onResolvedMedia?: (assets: Asset[]) => void;
}) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [failedIds, setFailedIds] = useState<Record<string, boolean>>({});
  const [activeIdx, setActiveIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const key = assetIds.join('|');
  useEffect(() => {
    let alive = true;
    setAssets([]);
    setFailedIds({});
    setActiveIdx(0);
    setLightboxOpen(false);
    if (assetIds.length && window.gravity?.assets?.list) {
      void window.gravity.assets
        .list()
        .then((rows) => {
          if (!alive) return;
          const byId = new Map((rows as Asset[]).map((a) => [a.id, a]));
          const ordered: Asset[] = [];
          for (const id of assetIds) {
            const found = byId.get(id);
            if (found) ordered.push(found);
          }
          setAssets(ordered);
        })
        .catch(() => {
          if (alive) setFailedIds({ __load__: true });
        });
    }
    return () => {
      alive = false;
    };
  }, [key]);

  const inlineIds = useMemo(
    () => new Set([...(variant.materialImages?.assetIds ?? []), ...(articleImages ?? []).map((a) => a?.id)]),
    [variant.materialImages?.assetIds, articleImages]
  );

  const mediaAssets = useMemo(() => {
    const valid = assets.filter((a) => isUsableMediaAsset(a) && (!inlineIds.has(a.id) || a.id === variant.coverAssetId));
    if (!variant.coverAssetId) return valid;
    const coverIdx = valid.findIndex((a) => a.id === variant.coverAssetId);
    if (coverIdx <= 0) return valid;
    return [valid[coverIdx], ...valid.slice(0, coverIdx), ...valid.slice(coverIdx + 1)];
  }, [assets, inlineIds, variant.coverAssetId]);

  useEffect(() => {
    onResolvedMedia?.(mediaAssets);
  }, [mediaAssets, onResolvedMedia]);

  useEffect(() => {
    if (activeIdx >= mediaAssets.length) setActiveIdx(0);
  }, [activeIdx, mediaAssets.length]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false);
      else if (e.key === 'ArrowLeft' && mediaAssets.length > 1) {
        setActiveIdx((i) => (i - 1 + mediaAssets.length) % mediaAssets.length);
      } else if (e.key === 'ArrowRight' && mediaAssets.length > 1) {
        setActiveIdx((i) => (i + 1) % mediaAssets.length);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxOpen, mediaAssets.length]);

  const activeMedia = mediaAssets[activeIdx] ?? mediaAssets[0];
  const activeFailed = Boolean(failedIds.__load__ || (activeMedia && failedIds[activeMedia.id]));
  const posterPath = extractAssetPosterPath(activeMedia);
  const hasGallery = mediaAssets.length > 1;

  const markFailed = (id: string) => {
    setFailedIds((prev) => ({ ...prev, [id]: true }));
  };

  return (
    <article className={`gravity-content-document ${compact ? 'is-compact' : ''}`}>
      <div className={`gravity-document-media ${hasGallery ? 'has-gallery' : ''}`}>
        {activeMedia?.filePath && !activeFailed ? (
          activeMedia.type === 'video' ? (
            <div className="flex w-full flex-col items-center gap-2 rounded-xl border border-border bg-muted/40 p-2.5">
              {posterPath ? (
                <img
                  src={fileUrl(posterPath)}
                  alt={activeMedia.title}
                  className="max-h-52 w-full rounded-lg bg-black/80 object-contain"
                  onError={() => markFailed(activeMedia.id)}
                />
              ) : (
                <div className="flex h-36 w-full flex-col items-center justify-center gap-1.5 rounded-lg bg-slate-900/80 text-slate-300">
                  <Film className="size-7 text-indigo-400" />
                  <span className="text-xs">MP4 视频成片已就绪</span>
                </div>
              )}
              <OpenInPlayer filePath={activeMedia.filePath} label="用系统播放器预览成片" />
            </div>
          ) : (
            <div className="group relative">
              <img
                src={fileUrl(activeMedia.filePath)}
                alt={activeMedia.title}
                className="gravity-document-hero-img cursor-zoom-in"
                onClick={() => setLightboxOpen(true)}
                onError={() => markFailed(activeMedia.id)}
              />
              {hasGallery && (
                <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium tabular-nums text-white backdrop-blur-sm">
                  {activeIdx + 1} / {mediaAssets.length}
                  {activeIdx === 0 ? ' · 封面' : ''}
                </span>
              )}
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                aria-label="放大预览配图"
                title="查看大图"
                className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-lg bg-black/55 text-white opacity-80 backdrop-blur-sm transition-opacity hover:bg-black/80 hover:opacity-100"
              >
                <Maximize2 className="size-3.5" />
              </button>
              {hasGallery && (
                <>
                  <button
                    type="button"
                    aria-label="上一张配图"
                    onClick={() => setActiveIdx((i) => (i - 1 + mediaAssets.length) % mediaAssets.length)}
                    className="absolute left-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white opacity-0 backdrop-blur-sm transition-opacity hover:bg-black/75 group-hover:opacity-100"
                  >
                    <ChevronLeft className="size-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="下一张配图"
                    onClick={() => setActiveIdx((i) => (i + 1) % mediaAssets.length)}
                    className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white opacity-0 backdrop-blur-sm transition-opacity hover:bg-black/75 group-hover:opacity-100"
                  >
                    <ChevronRight className="size-4" />
                  </button>
                </>
              )}
            </div>
          )
        ) : (
          <div className="gravity-cover-placeholder">
            <Image size={32} />
            <strong>{activeFailed ? '素材暂时无法读取' : variant.coverIdea ? '封面构思' : '尚未关联封面'}</strong>
            <p>{variant.coverIdea || '选好素材后，封面会显示在这里。'}</p>
            {onCreateCover && (
              <button type="button" className="gravity-cover-create" onClick={onCreateCover}>
                {variant.coverIdea ? '按封面构思生成封面' : '去图片创作生成封面'}
              </button>
            )}
          </div>
        )}

        {hasGallery && (
          <div className="gravity-document-thumbs" role="tablist" aria-label="套图缩略图切换">
            {mediaAssets.map((item, idx) => {
              const thumbSrc =
                item.type === 'video'
                  ? extractAssetPosterPath(item)
                  : item.filePath;
              const active = idx === activeIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveIdx(idx)}
                  title={item.title || `第 ${idx + 1} 张`}
                  className={`gravity-document-thumb ${active ? 'is-active' : ''}`}
                >
                  {thumbSrc ? (
                    <img src={fileUrl(thumbSrc)} alt={item.title || `图 ${idx + 1}`} />
                  ) : (
                    <Film className="size-4 text-muted-foreground" />
                  )}
                  <span>{idx === 0 ? '封面' : `图${idx + 1}`}</span>
                </button>
              );
            })}
          </div>
        )}

        <small>
          {activeMedia
            ? hasGallery
              ? `${activeMedia.title}（共 ${mediaAssets.length} 张套图）`
              : activeMedia.title
            : assetIds.length
              ? `${assetIds.length} 项关联素材`
              : '内容预览'}
        </small>
        {activeMedia && onCreateCover && (
          <button type="button" className="gravity-cover-create" onClick={onCreateCover}>
            重新生成封面
          </button>
        )}
      </div>

      <div className="gravity-document-story">
        <div className="gravity-document-channel">
          <ChannelIcon channel={channel} size={25} />
          <span>{CHANNEL_LABELS[channel]}</span>
          <span>待审核草稿</span>
        </div>
        <h2>{variant.title || '尚未填写标题'}</h2>
        <div className="gravity-document-prose">
          {channel === 'zhihu' && onArticleImagesChange ? (
            <ZhihuArticle
              body={variant.body}
              images={articleImages ?? []}
              onChange={onArticleImagesChange}
              onCreateImage={onCreateImage}
            />
          ) : (
            variant.body || '尚未填写正文'
          )}
        </div>
        {!!variant.hashtags?.length && (
          <p className="gravity-document-tags">{variant.hashtags.map((t) => `#${t}`).join('　')}</p>
        )}
        {!!variant.mediaPlan?.length && (
          <details className="gravity-document-scenes">
            <summary>
              {variant.mediaKind === 'video' ? '查看视频分镜' : '查看画面方案'} · {variant.mediaPlan.length} 项
            </summary>
            <ol>
              {variant.mediaPlan.map((scene, i) => (
                <li key={i}>{scene}</li>
              ))}
            </ol>
          </details>
        )}
      </div>

      {lightboxOpen && activeMedia && activeMedia.type !== 'video' && activeMedia.filePath &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="套图大图预览"
            className="fixed inset-0 z-[260] flex items-center justify-center bg-black/82 p-6 backdrop-blur-sm"
            onClick={() => setLightboxOpen(false)}
          >
            <div
              className="relative flex max-h-[90vh] max-w-[90vw] flex-col items-center gap-3"
              onClick={(e) => e.stopPropagation()}
            >
              <img
                src={fileUrl(activeMedia.filePath)}
                alt={activeMedia.title}
                className="max-h-[78vh] max-w-[84vw] rounded-2xl object-contain shadow-2xl"
              />
              <div className="flex items-center gap-3 rounded-full bg-black/65 px-4 py-1.5 text-xs text-white/95 backdrop-blur-md">
                {hasGallery && (
                  <span className="font-semibold tabular-nums">
                    {activeIdx + 1} / {mediaAssets.length}
                  </span>
                )}
                <span className="max-w-[52vw] truncate">{activeMedia.title}</span>
              </div>
              {hasGallery && (
                <>
                  <button
                    type="button"
                    aria-label="上一张"
                    onClick={() => setActiveIdx((i) => (i - 1 + mediaAssets.length) % mediaAssets.length)}
                    className="fixed left-6 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-md hover:bg-white/25"
                  >
                    <ChevronLeft className="size-6" />
                  </button>
                  <button
                    type="button"
                    aria-label="下一张"
                    onClick={() => setActiveIdx((i) => (i + 1) % mediaAssets.length)}
                    className="fixed right-6 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-md hover:bg-white/25"
                  >
                    <ChevronRight className="size-6" />
                  </button>
                </>
              )}
              <button
                type="button"
                aria-label="关闭大图预览"
                onClick={() => setLightboxOpen(false)}
                className="fixed right-6 top-6 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-md hover:bg-white/25"
              >
                <X className="size-5" />
              </button>
            </div>
          </div>,
          document.body
        )}
    </article>
  );
}
