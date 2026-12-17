import { ASSET_TYPE_LABELS, CHANNELS, type Asset, type ReferenceSourceMeta } from "../../types";

export function safeReferenceUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 4096) return null;
  try { const url = new URL(raw); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max: number) => typeof value === "string" && value.length <= max;

export function normalizeReferenceSource(raw: unknown): ReferenceSourceMeta | null {
  if (!object(raw) || !text(raw.platformNoteId, 200) || !raw.platformNoteId || !safeReferenceUrl(raw.platformUrl) || !Number.isSafeInteger(raw.collectedAt) || (raw.collectedAt as number) < 0) return null;
  for (const [key, max] of [["authorId",200],["authorName",500],["thumbnailPath",4096],["styleHint",2000]] as const) {
    if (raw[key] !== undefined && !text(raw[key],max)) return null;
  }
  if (raw.thumbnailUrl !== undefined && !safeReferenceUrl(raw.thumbnailUrl)) return null;
  let stats: ReferenceSourceMeta["stats"];
  if (raw.stats !== undefined) {
    if (!object(raw.stats)) return null;
    stats = {};
    for (const key of ["likes","collects","comments"] as const) {
      const value = raw.stats[key];
      if (value !== undefined) {
        if (!Number.isSafeInteger(value) || (value as number) < 0) return null;
        stats[key] = value as number;
      }
    }
  }
  return { platformNoteId: raw.platformNoteId as string, platformUrl: safeReferenceUrl(raw.platformUrl)!, collectedAt: raw.collectedAt as number,
    ...(raw.authorId === undefined ? {} : {authorId:raw.authorId as string}),
    ...(raw.authorName === undefined ? {} : {authorName:raw.authorName as string}),
    ...(raw.thumbnailPath === undefined ? {} : {thumbnailPath:raw.thumbnailPath as string}),
    ...(raw.thumbnailUrl === undefined ? {} : {thumbnailUrl:safeReferenceUrl(raw.thumbnailUrl)!}),
    ...(raw.styleHint === undefined ? {} : {styleHint:raw.styleHint as string}), ...(stats ? {stats} : {}) };
}

export function normalizeAsset(raw: unknown): {ok:true;value:Asset} | {ok:false;reason:string} {
  if (!object(raw) || !text(raw.id,200) || !(raw.id as string).trim() || !text(raw.title,1000)) return {ok:false,reason:"素材编号或标题无效"};
  if (raw.kind !== undefined && raw.kind !== "real" && raw.kind !== "generated") return {ok:false,reason:"素材分类无效"};
  if (raw.type !== undefined && (typeof raw.type !== "string" || !Object.hasOwn(ASSET_TYPE_LABELS,raw.type))) return {ok:false,reason:"素材类型无效"};
  if (raw.channel != null && !CHANNELS.includes(raw.channel as never)) return {ok:false,reason:"素材渠道无效"};
  if (raw.tags !== undefined && (!Array.isArray(raw.tags) || raw.tags.length > 100 || raw.tags.some(tag => !text(tag,500)))) return {ok:false,reason:"素材标签须为字符串数组，最多 100 项"};
  for (const [key,max] of [["body",100000],["filePath",4096],["taskId",200]] as const) {
    if (raw[key] != null && !text(raw[key],max)) return {ok:false,reason:`素材 ${key} 字段无效`};
  }
  if (raw.createdAt !== undefined && (!Number.isSafeInteger(raw.createdAt) || (raw.createdAt as number) < 0)) return {ok:false,reason:"素材创建时间无效"};
  if (raw.source !== undefined && raw.source !== "user" && raw.source !== "reference") return {ok:false,reason:"素材来源无效"};
  const sourceMeta = raw.sourceMeta == null ? undefined : normalizeReferenceSource(raw.sourceMeta);
  if (sourceMeta === null || (raw.source === "reference" && !sourceMeta)) return {ok:false,reason:"参考素材来源信息无效"};
  return {ok:true,value:{id:raw.id as string,title:raw.title as string,kind:(raw.kind ?? "real") as Asset["kind"],type:(raw.type ?? "screenshot") as Asset["type"],
    tags:(raw.tags ?? []) as string[], createdAt:(raw.createdAt ?? Date.now()) as number,
    body:raw.body == null ? undefined : raw.body as string,filePath:raw.filePath == null ? undefined : raw.filePath as string,channel:raw.channel == null ? undefined : raw.channel as Asset["channel"],taskId:raw.taskId == null ? undefined : raw.taskId as string,
    source:(raw.source ?? "user") as Asset["source"], ...(sourceMeta ? {sourceMeta} : {})}};
}

/** 旧异常标签不应阻断整个素材库；读取时兼容，不回写原记录。 */
export function readableAsset<T extends {tags: unknown}>(asset: T): T & {tags:string[]} {
  return {...asset,tags:Array.isArray(asset.tags) ? asset.tags.filter((tag:unknown):tag is string=>typeof tag === "string") : []};
}
