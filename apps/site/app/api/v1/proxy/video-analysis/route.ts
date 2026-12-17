import { requireAuth } from '@/lib/api/requireAuth';
import { resolveAIService } from '@/lib/ai/serviceConfig';
import { executeVideoAnalysis } from '@/lib/ai/executeVideoAnalysis';
export const runtime='nodejs';
export const maxDuration=240;
export async function GET(req:Request){
 const auth=await requireAuth(req);if('response' in auth)return auth.response;
 let available=false;try{available=!!await resolveAIService('qwen');}catch{}
 return Response.json({available},{headers:{'Cache-Control':'no-store'}});
}
export async function POST(req:Request){
 const auth=await requireAuth(req);if('response' in auth)return auth.response;
 return executeVideoAnalysis(req,auth.user.id);
}
