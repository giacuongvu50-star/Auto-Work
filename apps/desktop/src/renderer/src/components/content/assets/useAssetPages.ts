import { readableVariants, readableAsset, readableCompliance } from "@gravity/core";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Asset, AssetKind, GeneratedContent } from "@gravity/core";

interface Page<T> { items: T[]; total: number; nextCursor: string | null }
function usePages<T extends {id:string}>(fetchPage: (next?:string)=>Promise<Page<T>>) {
  const [assets, setAssets] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const load = useCallback(async (next?: string) => {
    const ticket = ++generation.current;
    setLoading(true); setError("");
    try {
      const page = await fetchPage(next);
      if (ticket !== generation.current) return;
      setAssets(previous => next ? [...previous, ...page.items.filter(a => !previous.some(p => p.id === a.id))] : page.items);
      setTotal(page.total); setCursor(page.nextCursor);
    } catch (e) { if (ticket === generation.current) setError(e instanceof Error ? e.message : "素材读取失败，请重试"); }
    finally { if (ticket === generation.current) setLoading(false); }
  }, [fetchPage]);
  useEffect(() => {
    generation.current++; setCursor(null); setLoading(true);
    const timer = setTimeout(() => void load(), 200);
    return () => { clearTimeout(timer); generation.current++; };
  }, [load]);
  return { items: assets, total, loading, error, cursor, load, loadMore: () => cursor && !loading ? load(cursor) : undefined };
}

export function useAssetPages(kind: AssetKind, query: string, type: string, enabled=true) {
  const fetchPage = useCallback(async (cursor?:string):Promise<Page<Asset>> => {
    if(!enabled)return {items:[],total:0,nextCursor:null};
    const page=await window.gravity.assets.page({kind,query,type,...(kind==="real"?{libraryOnly:"1"}:{}),...(cursor?{cursor}:{})});
    return {...page,items:page.assets.map(readableAsset)};
  },[kind,query,type,enabled]);
  const {items,...state}=usePages(fetchPage); return {...state,assets:items};
}
export function useContentPages(query:string,enabled=true) {
  const fetchPage = useCallback(async (cursor?:string):Promise<Page<GeneratedContent>> => {
    if(!enabled)return {items:[],total:0,nextCursor:null};
    const page=await window.gravity.content.page({query,...(cursor?{cursor}:{})});
    return {...page,items:page.contents.map(content => ({ ...content, variants: readableVariants(content.variants), compliance: readableCompliance(content.compliance) ?? undefined }))};
  },[query,enabled]);
  const {items,...state}=usePages(fetchPage); return {...state,contents:items};
}
