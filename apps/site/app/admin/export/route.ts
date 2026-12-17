import { cookies } from "next/headers";
import { SESSION_COOKIE } from "@/lib/adminAuth";
import { audited, consoleActor } from "@/lib/admin/audit";
import { auditActionLabels, getAuditPage } from "@/lib/admin/auditRecords";
import { getConsoleSession } from "@/lib/admin/consoleSessions";
import {
  buildAdminCsv,
  buildAdminExportFilename,
  formatAdminCsvTimestamp,
} from "@/lib/admin/csvExport";
import { fmtMoney, statusText } from "@/lib/admin/format";
import {
  getUsersPage,
  USER_STATUS_FILTERS,
  type UserStatusFilter,
} from "@/lib/admin/queries";
import {
  getInvoicePage,
  getPaymentPage,
  readRecordFilter,
  type RawSearchParams,
} from "@/lib/admin/records";
import { PLANS_SEED } from "@/lib/billing/plansData";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_EXPORT_ROWS = 2000;
const EXPORT_KINDS = new Set(["users", "payments", "invoices", "audit"]);
const ACTIVE_PLANS = new Set(PLANS_SEED.filter((p) => p.active).map((p) => p.id));

function readRawParams(url: URL): RawSearchParams {
  const out: RawSearchParams = {};
  url.searchParams.forEach((value, key) => {
    if (!(key in out)) out[key] = value;
  });
  return out;
}

export async function GET(request: Request): Promise<Response> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = await getConsoleSession(token);
  if (!session) {
    return Response.json({ error: "未登录或管理员会话已失效" }, { status: 401 });
  }

  const url = new URL(request.url);
  const type = (url.searchParams.get("type") ?? "").trim();
  if (!EXPORT_KINDS.has(type)) {
    return Response.json({ error: "不支持的导出类型" }, { status: 400 });
  }

  const raw = readRawParams(url);

  const csv = await audited(consoleActor(), "admin.export", type, async () => {
    if (type === "users") {
      const query = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
      const rawPlan = (url.searchParams.get("plan") ?? "").trim();
      const plan = ACTIVE_PLANS.has(rawPlan) ? rawPlan : undefined;
      const rawStatus = (url.searchParams.get("status") ?? "").trim();
      const status = USER_STATUS_FILTERS.includes(rawStatus as UserStatusFilter)
        ? (rawStatus as UserStatusFilter)
        : undefined;
      const { items } = await getUsersPage({
        plan,
        status,
        query,
        limit: MAX_EXPORT_ROWS,
        offset: 0,
      });
      return buildAdminCsv(
        ["用户 ID", "邮箱", "当前档位", "订阅状态", "到期时间（北京时间）", "注册时间（北京时间）"],
        items.map((u) => [
          u.id,
          u.email,
          u.plan,
          statusText(u.subscriptionStatus),
          formatAdminCsvTimestamp(u.planRenewsAt),
          formatAdminCsvTimestamp(u.createdAt),
        ]),
      );
    }

    if (type === "payments") {
      const filter = readRecordFilter(raw, "payment", ["", "live", "mock"]);
      const { items } = await getPaymentPage({ ...filter, page: 1 }, MAX_EXPORT_ROWS);
      return buildAdminCsv(
        ["订单 ID", "用户邮箱", "用户 ID", "档位", "金额", "金额（分）", "支付渠道", "成功时间（北京时间）"],
        items.map((p) => [
          p.id,
          p.email,
          p.userId,
          p.plan,
          fmtMoney(p.amountCents),
          p.amountCents,
          p.provider === "mock" ? "模拟支付" : p.provider,
          formatAdminCsvTimestamp(p.succeededAt),
        ]),
      );
    }

    if (type === "invoices") {
      const filter = readRecordFilter(raw, "invoice", ["", "issued", "paid", "draft", "void"]);
      const { items } = await getInvoicePage({ ...filter, page: 1 }, MAX_EXPORT_ROWS);
      return buildAdminCsv(
        [
          "账单 ID",
          "用户邮箱",
          "用户 ID",
          "账期开始",
          "账期结束",
          "小计",
          "超量费用",
          "合计",
          "状态",
          "出账时间（北京时间）",
          "支付时间（北京时间）",
        ],
        items.map((i) => [
          i.id,
          i.email,
          i.userId,
          formatAdminCsvTimestamp(i.periodStart),
          formatAdminCsvTimestamp(i.periodEnd),
          fmtMoney(i.subtotalCents),
          fmtMoney(i.overageCents),
          fmtMoney(i.totalCents),
          statusText(i.status),
          formatAdminCsvTimestamp(i.issuedAt),
          formatAdminCsvTimestamp(i.paidAt),
        ]),
      );
    }

    const filter = readRecordFilter(raw, "", []);
    const { items } = await getAuditPage({ ...filter, page: 1 }, MAX_EXPORT_ROWS);
    return buildAdminCsv(
      ["记录 ID", "时间（北京时间）", "操作者", "动作", "动作代码", "结果", "目标对象", "关联 ID"],
      items.map((row) => [
        row.id,
        formatAdminCsvTimestamp(row.created_at),
        row.actor,
        auditActionLabels[row.action] ?? row.action,
        row.action,
        row.outcome,
        row.target,
        row.request_id,
      ]),
    );
  });

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${buildAdminExportFilename(type)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
