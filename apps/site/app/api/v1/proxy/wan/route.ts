import {requireAuth} from '@/lib/api/requireAuth';
import {executeWan} from '@/lib/ai/executeWan';
import {wanReadiness} from '@/lib/ai/wanReadiness';
export const runtime='nodejs';
export const maxDuration=240;
export async function POST(req:Request){const auth=await requireAuth(req);if('response'in auth)return auth.response;return executeWan(req,auth.user);}
export async function GET(req:Request){
  const auth=await requireAuth(req);if('response'in auth)return auth.response;
  return Response.json(await wanReadiness(),{headers:{'Cache-Control':'no-store'}});
}
