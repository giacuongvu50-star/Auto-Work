import { requireAuth } from '@/lib/api/requireAuth';
import { validId } from '@/lib/production/contracts';
import { ownedPreparation, preparationView } from '@/lib/production/planning/preparation';
export const runtime='nodejs';
export async function GET(req:Request,context:{params:Promise<{id:string}>}) {
  const auth=await requireAuth(req);if('response' in auth)return auth.response;
  const {id}=await context.params;
  const row=validId(id)?await ownedPreparation(auth.user.id,id):null;
  if(!row)return Response.json({error:'找不到此制作资料。'},{status:404});
  return Response.json(preparationView(row),{headers:{'Cache-Control':'no-store'}});
}
