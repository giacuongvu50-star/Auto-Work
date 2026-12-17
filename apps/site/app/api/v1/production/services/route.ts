import {requireAuth} from '@/lib/api/requireAuth';
import {wanReadiness} from '@/lib/ai/wanReadiness';
export const runtime='nodejs';
export async function GET(req:Request){
 const auth=await requireAuth(req);if('response' in auth)return auth.response;
 return Response.json({wan:await wanReadiness()},{headers:{'Cache-Control':'no-store'}});
}
