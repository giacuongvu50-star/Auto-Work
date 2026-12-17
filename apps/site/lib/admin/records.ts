import { getPool } from "@/lib/db/client";

export type RawSearchParams = Record<string, string | string[] | undefined>;
export function normalizeSearchParams(raw:RawSearchParams):SearchParams { return Object.fromEntries(Object.entries(raw).map(([key,value])=>[key,Array.isArray(value)?value[0]:value])); }
export type SearchParams = Record<string, string | undefined>;
export type RecordFilter = { query: string; start: string; end: string; from?: Date; until?: Date; page: number; status: string; error?: string };
export const RECORD_PAGE_SIZE = 25;

export function readRecordFilter(raw: RawSearchParams, prefix: string, statuses: readonly string[]): RecordFilter {
  const sp=normalizeSearchParams(raw);
  const query = (sp[`${prefix}q`] ?? "").trim().slice(0, 200);
  const start = sp[`${prefix}from`] ?? "", end = sp[`${prefix}to`] ?? "";
  const parse = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
    const date = new Date(value + "T00:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : undefined;
  };
  const from = start ? parse(start) : undefined, last = end ? parse(end) : undefined;
  const error = (start && !from) || (end && !last) ? "请输入有效的日期。" : from && last && from > last ? "起始日期不能晚于结束日期。" : undefined;
  const pageNumber = Number(sp[`${prefix}page`] ?? 1);
  const page = Number.isSafeInteger(pageNumber) && pageNumber > 0 ? pageNumber : 1;
  const status = statuses.includes(sp[`${prefix}status`] ?? "") ? sp[`${prefix}status`]! : "";
  return { query, start, end, from, until: last ? new Date(last.getTime() + 86400000) : undefined, page, status, error: error || undefined };
}

export function recordLink(path: string, sp: SearchParams, changes: Record<string, string | number | undefined>, hash = ""): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(sp)) if (value !== undefined && !["ok", "error", "summary", "cleared", "_form"].includes(key)) params.set(key, value);
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined || value === "" || (key.endsWith("page") && value === 1)) params.delete(key);
    else params.set(key, String(value));
  }
  return path + (params.size ? `?${params}` : "") + hash;
}

export interface InvoiceRecord { id:string; userId:string; email:string; periodStart:Date; periodEnd:Date; subtotalCents:number; overageCents:number; totalCents:number; status:string; issuedAt:Date|null; paidAt:Date|null }
export interface PaymentRecord { id:string; userId:string; email:string; plan:string; amountCents:number; provider:string; succeededAt:Date|null }
export interface AlertRecord { id:string; tenantId:string; userId:string|null; email:string|null; eventType:string; recipientEmail:string; templateKey:string; status:string; attempts:number; nextAttemptAt:Date; lastError:string|null; sentAt:Date|null; createdAt:Date; dedupeKey:string|null }
export interface RecordPage<T> { items:T[]; total:number; page:number; pages:number }

/** 总数、越界页处理与记录读取共享一个只读快照。字段名均来自固定分支。 */
export async function fetchPage<T>(source: string, columns: string, order: string, conditions: string[], values: unknown[], requested: number, pageSize = RECORD_PAGE_SIZE): Promise<RecordPage<T>> {
  const client = await getPool().connect();
  const limit = Math.min(2000, Math.max(1, pageSize));
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const total = Number((await client.query(`SELECT count(*)::int AS total FROM ${source} ${where}`, values)).rows[0].total);
    const pages = Math.max(1, Math.ceil(total / limit)), page = Math.min(requested, pages);
    const { rows } = await client.query(`SELECT ${columns} FROM ${source} ${where} ORDER BY ${order} LIMIT ${limit} OFFSET $${values.length + 1}`, [...values, (page - 1) * limit]);
    await client.query("COMMIT");
    return { items: rows as T[], total, page, pages };
  } catch (error) { await client.query("ROLLBACK").catch(() => {}); throw error; }
  finally { client.release(); }
}

export async function getInvoicePage(filter: RecordFilter, pageSize = RECORD_PAGE_SIZE): Promise<RecordPage<InvoiceRecord>> {
  const values: unknown[] = [], conditions: string[] = [];
  const value = (v: unknown) => { values.push(v); return `$${values.length}`; };
  if (filter.query) { const q = value(filter.query); conditions.push(`(i.id=${q} OR i.user_id=${q} OR position(lower(${q}) in lower(u.email))>0)`); }
  if (filter.status) conditions.push(`i.status=${value(filter.status)}`);
  if (filter.from) conditions.push(`i.period_end>${value(filter.from)}`);
  if (filter.until) conditions.push(`i.period_start<${value(filter.until)}`);
  return fetchPage("invoices i JOIN users u ON u.id=i.user_id", 'i.id,i.user_id AS "userId",u.email,i.period_start AS "periodStart",i.period_end AS "periodEnd",i.subtotal_cents AS "subtotalCents",i.overage_cents AS "overageCents",i.total_cents AS "totalCents",i.status,i.issued_at AS "issuedAt",i.paid_at AS "paidAt"', "i.period_start DESC,i.id DESC", conditions, values, filter.page, pageSize);
}

export async function getPaymentPage(filter: RecordFilter, pageSize = RECORD_PAGE_SIZE): Promise<RecordPage<PaymentRecord>> {
  const values: unknown[] = [], conditions = ["p.status='succeeded'"];
  const value = (v: unknown) => { values.push(v); return `$${values.length}`; };
  if (filter.query) { const q = value(filter.query); conditions.push(`(p.id=${q} OR p.user_id=${q} OR position(lower(${q}) in lower(u.email))>0)`); }
  if (filter.status === "mock") conditions.push("p.provider='mock'");
  if (filter.status === "live") conditions.push("p.provider<>'mock'");
  if (filter.from) conditions.push(`p.succeeded_at>=${value(filter.from)}`);
  if (filter.until) conditions.push(`p.succeeded_at<${value(filter.until)}`);
  return fetchPage("payment_intents p JOIN users u ON u.id=p.user_id", 'p.id,p.user_id AS "userId",u.email,p.plan_id AS plan,p.amount_cents AS "amountCents",p.provider,p.succeeded_at AS "succeededAt"', "p.succeeded_at DESC NULLS LAST,p.id DESC", conditions, values, filter.page, pageSize);
}

export async function getAlertPage(status: string, category: string, requested: number, query = ""): Promise<RecordPage<AlertRecord>> {
  const values: unknown[] = [status];
  const conditions = ["a.status=$1"];
  if (category === "delivery") conditions.push("coalesce(a.last_error,'')<>'admin: clear-dedupe'");
  if (category === "released") conditions.push("a.last_error='admin: clear-dedupe'");
  const q = query.trim().slice(0, 200);
  if (q) {
    values.push(q);
    const p = `$${values.length}`;
    conditions.push(`(position(lower(${p}) in lower(coalesce(u.email,'')))>0 OR position(lower(${p}) in lower(a.event_type))>0 OR position(lower(${p}) in lower(a.recipient_email))>0 OR position(lower(${p}) in lower(coalesce(a.last_error,'')))>0)`);
  }
  return fetchPage("alert_outbox a LEFT JOIN users u ON replace(u.id,'-','')=replace(a.tenant_id,'-','')", 'a.id,a.tenant_id AS "tenantId",u.id AS "userId",u.email,a.event_type AS "eventType",a.recipient_email AS "recipientEmail",a.template_key AS "templateKey",a.status,a.attempts,a.next_attempt_at AS "nextAttemptAt",a.last_error AS "lastError",a.sent_at AS "sentAt",a.created_at AS "createdAt",a.template_vars->>\'dedupeKey\' AS "dedupeKey"', "a.created_at DESC,a.id DESC", conditions, values, requested);
}
