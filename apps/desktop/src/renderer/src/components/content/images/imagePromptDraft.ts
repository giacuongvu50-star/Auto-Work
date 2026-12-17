import type { ImageCardCopy } from "@gravity/core";

export interface ImagePromptDraft {
  version: 1;
  modelId?: string;
  quality?: "quick" | "standard";
  style?: string;
  imageResults?: { filePath: string; mimeType: string; placeholder?: boolean; notice?: string; pageIndex: number }[];
  imageBatchKey?: string;
  result?: {filePath:string;mimeType:string;placeholder?:boolean;notice?:string} | null;
  prompt: string;
  imageCount: number;
  imagePrompts: { title: string; prompt: string; card?: ImageCardCopy }[];
  imageCard?: ImageCardCopy;
  imageLayout: "card" | "model";
  sourceImageCount: number;
  loadedVariantId?: string;
  promptEdited: boolean;
  editedPages: number[];
  failedOptimizations: number[];
  singleImageDraft: { prompt: string; card?: ImageCardCopy };
}

export function readImagePromptDraft(key: string): ImagePromptDraft | null {
  try {
    const validCard = (c: any) => c === undefined || (c && typeof c.heading === "string" && typeof c.takeaway === "string" && Array.isArray(c.points) && c.points.every((p: unknown) => typeof p === "string"));
    const d = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!d || d.version !== 1 || typeof d.prompt !== "string"
      || !Number.isInteger(d.imageCount) || d.imageCount < 1 || d.imageCount > 9
      || !["card", "model"].includes(d.imageLayout)
      || !Array.isArray(d.imagePrompts) || d.imagePrompts.length > 9
      || !d.imagePrompts.every((p: any) => p && typeof p.title === "string" && typeof p.prompt === "string" && validCard(p.card))
      || !validCard(d.imageCard) || !validCard(d.singleImageDraft?.card)
      || (d.loadedVariantId !== undefined && typeof d.loadedVariantId !== "string")
      || !Number.isInteger(d.sourceImageCount) || d.sourceImageCount < 0 || d.sourceImageCount > 9
      || typeof d.promptEdited !== "boolean"
      || ![d.editedPages, d.failedOptimizations].every(a => Array.isArray(a) && a.every(i => Number.isInteger(i) && i >= 0 && i < 9))
      || typeof d.singleImageDraft?.prompt !== "string") return null;
    if ((d.modelId!==undefined&&typeof d.modelId!=='string')||(d.style!==undefined&&typeof d.style!=='string'))return null;
    if (d.quality !== undefined && !["quick", "standard"].includes(d.quality)) return null;
    const validResult = (r: any) => r && typeof r.filePath === 'string' && typeof r.mimeType === 'string' && (r.placeholder === undefined || typeof r.placeholder === 'boolean') && (r.notice === undefined || typeof r.notice === 'string');
    if (d.imageResults !== undefined && (!Array.isArray(d.imageResults) || d.imageResults.length > 9 || !d.imageResults.every((r:any)=>validResult(r) && Number.isInteger(r.pageIndex) && r.pageIndex>=0 && r.pageIndex<9))) return null;
    if (d.result != null && !validResult(d.result)) return null;
    if (d.imageBatchKey !== undefined && typeof d.imageBatchKey !== 'string') return null;
    return d;
  } catch { return null; }
}
