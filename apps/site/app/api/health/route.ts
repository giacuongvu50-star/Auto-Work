import { getPool } from "@/lib/db/client";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** 仅报告就绪状态，不返回数据库地址、异常或用户信息。 */
export async function GET() {
  try {
    await getPool().query("SELECT id FROM public.users LIMIT 0");
    return Response.json({ok:true},{headers:{"Cache-Control":"no-store"}});
  } catch {
    return Response.json({ok:false},{status:503,headers:{"Cache-Control":"no-store"}});
  }
}
