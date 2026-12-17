export const DRAFT_PREFIX = "gravity:admin-draft:";
export const DRAFT_TTL = 30 * 60_000;
export type AdminDraft = { at:number; route:string; values:Record<string,string>; baseline:Record<string,string>; open:boolean; focus?:string };
export function readDraft(raw: string | null, route: string, allowed: string[], now=Date.now()): AdminDraft | null {
  if (!raw || raw.length>64000) return null;
  try {
    const draft=JSON.parse(raw) as AdminDraft;
    if (!Number.isFinite(draft.at) || draft.at>now || now-draft.at>DRAFT_TTL || draft.route!==route || !draft.values || !draft.baseline) return null;
    const pick=(values:Record<string,string>)=>Object.fromEntries(allowed.filter(key=>typeof values[key]==="string").map(key=>[key,values[key].slice(0,12000)]));
    return {...draft,values:pick(draft.values),baseline:pick(draft.baseline),focus:allowed.includes(draft.focus??"")?draft.focus:undefined};
  } catch { return null; }
}
