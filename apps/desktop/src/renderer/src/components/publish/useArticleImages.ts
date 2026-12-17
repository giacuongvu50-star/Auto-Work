import { useEffect, useRef, useState } from "react";
import { type Asset, type ContentVariant } from "@gravity/core";
import { PLACEHOLDER_TAG } from "@/lib/fileUrl";
import type { ZhihuImages } from "./ZhihuArticle";
import { remapMaterialImages } from "./materialImageBindings";

export function focusArticleSlot(index: number) {
  window.requestAnimationFrame?.(() => {
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>(`button[data-material-slot="${index}"]`)).find(element => !element.closest("[hidden]"));
    button?.scrollIntoView?.({ block: "center" });
    button?.focus({ preventScroll: true });
  });
}

export function savedArticleImages(variant: ContentVariant | undefined, assets: Asset[]): ZhihuImages {
  const saved = variant?.materialImages;
  if (!saved) return [];
  return remapMaterialImages(saved.body, variant!.body, saved.assetIds).map(id => assets.find(asset => asset.id === id && asset.filePath && !asset.deletedAt && ["image", "screenshot"].includes(asset.type) && !(asset.tags ?? []).includes(PLACEHOLDER_TAG)));
}

export function useArticleImages(variant: ContentVariant | undefined) {
  const id = variant?.id;
  const body = variant?.body ?? "";
  const [state, setState] = useState<{ id?: string; body: string; images: ZhihuImages }>({ body: "", images: [] });
  const revision = useRef(0);
  const currentVariant = useRef(variant);
  currentVariant.current = variant;
  const saved = JSON.stringify(variant?.materialImages);
  useEffect(() => {
    setState(previous => ({ id, body, images: previous.id === id ? remapMaterialImages(previous.body, body, previous.images) : [] }));
  }, [id, body]);
  useEffect(() => {
    let active = true;
    const version = ++revision.current;
    if (variant?.materialImages) void window.gravity.assets.list().then(rows => {
      const current = currentVariant.current;
      if (active && revision.current === version && current && current.id === id) {
        setState({ id, body: current.body, images: savedArticleImages(current, rows as Asset[]) });
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [id, saved]);
  const images = state.id === id ? remapMaterialImages(state.body, body, state.images) : [];
  return [images, (images: ZhihuImages) => { ++revision.current; setState({ id, body, images }); }] as const;
}
