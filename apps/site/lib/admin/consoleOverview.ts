import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";

/** Read-only console aggregates; dates use UTC to match billing periods. */
export async function getConsoleOverview(period: 7 | 15 | 30 = 7) {
  const offset = ([7, 15, 30].includes(period) ? period : 7) - 1;
  const db = getDb();
  const [userResult, daysResult, revenueResult] = await Promise.all([
    db.execute(sql`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')::int AS new_month,
      count(*) FILTER (WHERE subscription_status IN ('active','past_due'))::int AS subscribed,
      count(*) FILTER (WHERE subscription_status IN ('active','past_due') AND plan_renews_at >= now() AND plan_renews_at < now()+interval '7 days')::int AS expiring FROM users`),
    db.execute(sql`WITH days AS (SELECT generate_series((now() AT TIME ZONE 'UTC')::date-${offset}::int,(now() AT TIME ZONE 'UTC')::date,interval '1 day')::date AS day),
      registrations AS (SELECT (created_at AT TIME ZONE 'UTC')::date AS day,count(*)::int AS value FROM users WHERE created_at >= ((now() AT TIME ZONE 'UTC')::date-${offset}::int) AT TIME ZONE 'UTC' GROUP BY 1),
      receipts AS (SELECT (succeeded_at AT TIME ZONE 'UTC')::date AS day,sum(amount_cents)::bigint AS value,coalesce(sum(amount_cents) FILTER (WHERE provider='mock'),0)::bigint AS simulated FROM payment_intents WHERE status='succeeded' AND succeeded_at >= ((now() AT TIME ZONE 'UTC')::date-${offset}::int) AT TIME ZONE 'UTC' GROUP BY 1)
      SELECT to_char(days.day,'MM.DD') AS label,coalesce(registrations.value,0) AS registrations,coalesce(receipts.value,0) AS receipts,coalesce(receipts.simulated,0) AS simulated FROM days LEFT JOIN registrations USING(day) LEFT JOIN receipts USING(day) ORDER BY days.day`),
    db.execute(sql`SELECT count(*)::int AS count,coalesce(sum(amount_cents),0)::bigint AS cents,coalesce(sum(amount_cents) FILTER (WHERE provider='mock'),0)::bigint AS simulated FROM payment_intents WHERE status='succeeded' AND succeeded_at >= date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`),
  ]);
  const u=userResult.rows[0] as Record<string,unknown>;const r=revenueResult.rows[0] as Record<string,unknown>;
  return {total:Number(u.total),newMonth:Number(u.new_month),subscribed:Number(u.subscribed),expiring:Number(u.expiring),paidCount:Number(r.count),paidCents:Number(r.cents),simulatedCents:Number(r.simulated),days:daysResult.rows.map(row=>({label:String(row.label),registrations:Number(row.registrations),receipts:Number(row.receipts),simulated:Number(row.simulated)}))};
}

/** Successful orders are the payment ledger; invoices are a separate billing document. */
export async function getRecentSuccessfulPayments() {
  const result = await getDb().execute(sql`SELECT p.id,p.user_id,u.email,p.plan_id,p.amount_cents,p.provider,p.succeeded_at FROM payment_intents p JOIN users u ON u.id=p.user_id WHERE p.status='succeeded' ORDER BY p.succeeded_at DESC NULLS LAST LIMIT 50`);
  return result.rows.map(row=>({id:String(row.id),userId:String(row.user_id),email:String(row.email),plan:String(row.plan_id),amountCents:Number(row.amount_cents),provider:String(row.provider),succeededAt:row.succeeded_at ? new Date(String(row.succeeded_at)) : null}));
}
