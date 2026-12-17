import { readWorkflow } from '@/lib/admin/vedmaxOperations';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const selector: {revision?:number; at?:number} = {};
  for (const key of ['revision','at'] as const) {
    const raw = params.get(key);
    if (raw === null) continue;
    if (!/^\d{1,15}$/.test(raw) || Object.keys(selector).length) {
      return Response.json({error:'工作流版本参数无效'}, {status:400});
    }
    selector[key] = Number(raw);
  }
  return Response.json(await readWorkflow(selector), {headers:{'Cache-Control':'no-store'}});
}
