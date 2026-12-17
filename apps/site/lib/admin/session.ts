import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE } from "@/lib/adminAuth";
import { getConsoleSession } from "./consoleSessions";
import { safeAdminReturnTo } from "./returnTo";
export { safeAdminReturnTo } from "./returnTo";

export async function requireAdminSession(returnTo?: string) {
  const token=(await cookies()).get(SESSION_COOKIE)?.value;
  const session=await getConsoleSession(token);
  if(!session)redirect(returnTo ? `/admin?returnTo=${encodeURIComponent(safeAdminReturnTo(returnTo))}` : "/admin");
  return session;
}
export async function requireRecentAdminSession(returnTo="/admin/dashboard#security") {
  const session=await requireAdminSession(returnTo);
  if(!session.recent)redirect(`/admin?reauth=1&returnTo=${encodeURIComponent(safeAdminReturnTo(returnTo))}`);
  return session;
}
