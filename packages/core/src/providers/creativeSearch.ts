/** MiniMax 官方 Coding Plan 搜索；只返回搜索证据，不让模型编造网址。 */
export interface CreativeSearchResult { title: string; url: string; snippet: string }
export async function searchCreativeReferences(key: string, query: string, fetchImpl: typeof fetch = fetch): Promise<CreativeSearchResult[]> {
  const response = await fetchImpl('https://api.minimaxi.com/v1/coding_plan/search', {
    method: 'POST', signal: AbortSignal.timeout(45000),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ q: query }),
  });
  if (!response.ok) throw new Error(`参考搜索不可用（${response.status}），请检查 MiniMax 搜索权限后重试`);
  const data = await response.json() as { base_resp?: { status_code?: number }; organic?: { title?: unknown; link?: unknown; snippet?: unknown }[] };
  if (data.base_resp?.status_code || !Array.isArray(data.organic)) throw new Error('参考搜索没有返回有效结果，请检查搜索权限');
  const seen = new Set<string>();
  return data.organic.flatMap(item => {
    if (typeof item.title !== 'string' || typeof item.link !== 'string') return [];
    try { const u = new URL(item.link); if (!/^https?:$/.test(u.protocol) || u.username || u.password || seen.has(u.href)) return []; seen.add(u.href); return [{ title: item.title.slice(0,200), url: u.href, snippet: typeof item.snippet === 'string' ? item.snippet.slice(0,600) : '' }]; } catch { return []; }
  }).slice(0,8);
}
