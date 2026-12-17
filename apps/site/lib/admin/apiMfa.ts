import { createHash, randomBytes } from "node:crypto";
import { getPool } from "@/lib/db/client";
import { hashToken } from "@/lib/auth/session";
import { verifyAdminOtp } from "@/lib/adminTotp";
import { sharedRateLimitGate } from "@/lib/api/sharedRateLimit";

export const ADMIN_PROOF_HEADER = "x-gravity-admin-proof";
const PROOF_RE = /^gap_[A-Za-z0-9_-]{43}$/;

/** Private server configuration: fixed account ID -> that person's TOTP secret. */
function factorFor(userId: string): { secret: string; fingerprint: string } | null {
  try {
    const factors: unknown = JSON.parse(process.env.GRAVITY_ADMIN_API_TOTP_SECRETS ?? "{}");
    if (!factors || typeof factors !== "object" || Array.isArray(factors) || !Object.hasOwn(factors, userId)) return null;
    const raw = (factors as Record<string, unknown>)[userId];
    if (typeof raw !== "string") return null;
    const secret = raw.replace(/\s/g, "").replace(/=+$/, "").toUpperCase();
    if (!/^[A-Z2-7]{32,128}$/.test(secret)) return null;
    return { secret, fingerprint: createHash("sha256").update(JSON.stringify(["admin-api", userId, secret])).digest("hex") };
  } catch { return null; }
}

function sessionHash(req: Request): string | null {
  const header = req.headers.get("authorization");
  return header?.startsWith("Bearer ") && header.length > 7 ? hashToken(header.slice(7)) : null;
}

/** Caller must already have verified the account's session and explicit admin role. */
export async function issueAdminApiProof(req: Request, userId: string, code: string): Promise<Response> {
  const factor = factorFor(userId);
  const session = sessionHash(req);
  if (!factor || !session) return Response.json({ error: "管理员二次验证尚未配置" }, { status: 503 });
  const denied = await sharedRateLimitGate(`admin-api:mfa:${userId}`, 5, 5 * 60_000);
  if (denied) return denied;
  if (!verifyAdminOtp(code, Date.now(), factor.secret)) return Response.json({ error: "验证码无效" }, { status: 403 });
  const replay = await sharedRateLimitGate(`admin-api:otp:${userId}:${factor.fingerprint}:${code}`, 1, 90_000);
  if (replay) return replay;
  const proof = `gap_${randomBytes(32).toString("base64url")}`;
  await getPool().query("DELETE FROM public.admin_api_proofs WHERE expires_at <= now()");
  const { rows: [issued] } = await getPool().query<{ expires_at: Date }>(`INSERT INTO public.admin_api_proofs
    (proof_hash,user_id,session_token_hash,factor_fingerprint,expires_at)
    VALUES ($1,$2,$3,$4,now()+interval '5 minutes') RETURNING expires_at`,
  [hashToken(proof), userId, session, factor.fingerprint]);
  return Response.json({ proof, expiresAt: issued.expires_at.toISOString() }, { headers: { "Cache-Control": "no-store" } });
}

export async function verifyAdminApiProof(req: Request, userId: string): Promise<boolean> {
  const proof = req.headers.get(ADMIN_PROOF_HEADER);
  const session = sessionHash(req);
  const factor = factorFor(userId);
  if (!proof || !PROOF_RE.test(proof) || !session || !factor) return false;
  const { rows } = await getPool().query(`SELECT 1 FROM public.admin_api_proofs
    WHERE proof_hash=$1 AND user_id=$2 AND session_token_hash=$3 AND factor_fingerprint=$4 AND expires_at>now()`,
  [hashToken(proof), userId, session, factor.fingerprint]);
  return rows.length === 1;
}
