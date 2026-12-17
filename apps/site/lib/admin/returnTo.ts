/** 返回地址只允许控制台内部路径，不承载任何操作授权。 */
export function safeAdminReturnTo(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 2048 || /[\\\u0000-\u0020]/.test(raw)) return "/admin/dashboard#security";
  try {
    const url = new URL(raw, "https://admin.invalid");
    if (url.origin !== "https://admin.invalid" || !/^\/admin\/(dashboard|users|billing|plans|releases|alerts|audit|privacy|ai|production)(\/|$)/.test(url.pathname)) return "/admin/dashboard#security";
    return url.pathname + url.search + url.hash;
  } catch { return "/admin/dashboard#security"; }
}

export function actionReturnTo(form: FormData, fallback: string): string {
  return safeAdminReturnTo(form.get("returnTo") || fallback);
}

export function actionResultUrl(back: string, outcome: Record<string, string>, form?: FormData): string {
  const url = new URL(safeAdminReturnTo(back), "https://admin.invalid");
  for (const name of ["ok", "error", "saved", "cleared", "summary", "_form", "_verified"]) url.searchParams.delete(name);
  for (const [key, value] of Object.entries(outcome)) url.searchParams.set(key, value);
  const draft = String(form?.get("draftKey") ?? "");
  if (/^[\w:-]{1,160}$/.test(draft)) url.searchParams.set("_form", draft);
  return url.pathname + url.search + url.hash;
}
