import { requireAdminIdentity } from "@/lib/admin/requireAdmin";
import { issueAdminApiProof } from "@/lib/admin/apiMfa";
export const runtime = "nodejs";
export async function POST(req: Request) {
  const auth = await requireAdminIdentity(req);
  if ("response" in auth) return auth.response;
  let code: string;
  try {
    const reader = req.body?.getReader();
    if (!reader) throw new Error("empty");
    let size = 0;
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024) { await reader.cancel(); return Response.json({ error: "请求过大" }, { status: 413 }); }
      chunks.push(value);
    }
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || typeof (body as { code?: unknown }).code !== "string") throw new Error("invalid");
    code = (body as { code: string }).code;
  } catch {
    return Response.json({ error: "请求体须包含验证码" }, { status: 400 });
  }
  try { return await issueAdminApiProof(req, auth.user.id, code); }
  catch { return Response.json({ error: "二次验证暂不可用，请稍后重试" }, { status: 503 }); }
}
