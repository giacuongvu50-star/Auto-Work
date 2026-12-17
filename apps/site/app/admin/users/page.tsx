import AdminSubmitButton from "@/components/admin/AdminSubmitButton";
import { ConsoleMetrics, ConsoleDistribution } from "@/components/admin/ConsoleSections";
import { getConsoleOverview } from "@/lib/admin/consoleOverview";
import { getMrrSummary } from "@/lib/admin/queries";
import AdminShell, { AdminTip } from "@/components/admin/AdminShell";
import { fmtDate, fmtTime, planBg, planFg, statusText } from "@/lib/admin/format";
import { getUsersPage, USER_STATUS_FILTERS, type UserStatusFilter } from "@/lib/admin/queries";
import { normalizeSearchParams, recordLink, type RawSearchParams } from "@/lib/admin/records";
import { requireAdminSession } from "@/lib/admin/session";
import { PLANS_SEED } from "@/lib/billing/plansData";

export const metadata = {
  title: "用户 · 引力场 Gravity 控制台",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;

/**
 * 档位筛选项**从 PLANS_SEED 派生**,不手抄。
 *
 * 原先这里是手写的一份,加 Plus 时没跟上 —— 于是管理员既筛不到 Plus 用户,
 * 手输 `?plan=plus` 也会被下面那行校验当成非法值悄悄忽略掉(筛选项同时兼作校验白名单)。
 * 只列在售档位:下架档位不会再有新用户落进去。
 */
const PLAN_FILTERS = [
  { value: "", label: "全部" },
  ...PLANS_SEED.filter((p) => p.active).map((p) => ({ value: p.id, label: p.displayName })),
];

const STATUS_FILTERS: ReadonlyArray<{ value: "" | UserStatusFilter; label: string }> = [
  { value: "", label: "全部订阅状态" },
  { value: "active", label: "有效订阅" },
  { value: "expiring", label: "7 天内到期" },
  { value: "past_due", label: "已逾期" },
];

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const sp = normalizeSearchParams(await searchParams);
  await requireAdminSession(recordLink("/admin/users",sp,{}));

  const query = (sp.q ?? "").trim().slice(0,200);
  const [overview,mrr] = await Promise.all([getConsoleOverview(),getMrrSummary()]);
  const plan = PLAN_FILTERS.some((f) => f.value && f.value === sp.plan) ? sp.plan : undefined;
  const status = USER_STATUS_FILTERS.includes(sp.status as UserStatusFilter)
    ? (sp.status as UserStatusFilter)
    : undefined;

  // ?page= 是外部输入:NaN / 负数 / 1e18 都要挡住。getUsersPage 会把 offset 夹到
  // 最后一页,这里把页码也夹到同一范围,避免「显示第 99 页、内容是第 1 页」。
  const requested = Math.floor(Number(sp.page ?? "1"));
  const requestedPage = Number.isFinite(requested) ? Math.max(1, requested) : 1;
  const { items, total } = await getUsersPage({
    plan,
    status,
    query,
    limit: PAGE_SIZE,
    offset: (requestedPage - 1) * PAGE_SIZE,
  });
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(requestedPage, totalPages);

  /** 翻页 / 切档位 / 切状态时保留其他查询条件 */
  const linkTo = (next: { plan?: string; status?: string; page?: number }) => {
    const q = new URLSearchParams();
    if(query) q.set("q",query);
    const p = next.plan !== undefined ? next.plan : plan;
    if (p) q.set("plan", p);
    const st = next.status !== undefined ? next.status : status;
    if (st) q.set("status", st);
    const pg = next.page ?? page;
    if (pg > 1) q.set("page", String(pg));
    const s = q.toString();
    return `/admin/users${s ? `?${s}` : ""}`;
  };

  const exportParams = new URLSearchParams({ type: "users" });
  if (query) exportParams.set("q", query);
  if (plan) exportParams.set("plan", plan);
  if (status) exportParams.set("status", status);

  return (
    <AdminShell
      section="users"
      eyebrow="USERS"
      title="用户"
      subtitle="全部注册用户、当前档位与订阅状态;点进行查看用量与账单。"
      badge={`共 ${total} 个用户`}
    >
      {sp.error === "user" && <AdminTip tone="error">缺少用户 ID,请从列表进入用户详情。</AdminTip>}

      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
        <a className="gravity-admin-mini-button" href="/admin/privacy">查看人工注销申请</a>
        <a className="gravity-admin-mini-button" href={`/admin/export?${exportParams.toString()}`}>导出当前列表 CSV</a>
      </div>
      <ConsoleMetrics items={[{label:"全部用户",value:overview.total,note:"累计注册账号",icon:"users"},{label:"有效订阅账号",value:overview.subscribed,note:"活跃与待续费账号",icon:"layers"},{label:"本月新增",value:overview.newMonth,note:"UTC 自然月新增账号",icon:"userPlus"},{label:"即将到期",value:overview.expiring,note:"未来 7 天内到期",icon:"clock"}]}/>
      <form action="/admin/users" className="console-search"><label htmlFor="user-search">搜索用户</label><input id="user-search" name="q" defaultValue={query} placeholder="输入邮箱关键词" maxLength={200}/>{plan&&<input type="hidden" name="plan" value={plan}/>}{status&&<input type="hidden" name="status" value={status}/>}<AdminSubmitButton className="gravity-primary-button">搜索</AdminSubmitButton><span>匹配 {total} 个用户</span>{query&&<a className="gravity-admin-mini-button" href={linkTo({ page: 1 }).replace(/[?&]q=[^&]*/,"").replace(/^\/admin\/users&/,"/admin/users?")}>清除搜索</a>}{(query||plan||status)&&<a className="gravity-admin-mini-button" href="/admin/users">重置筛选</a>}</form>
      <div className="gravity-admin-tabs">
        {PLAN_FILTERS.map((f) => (
          <a
            key={f.value || "all"}
            href={linkTo({ plan: f.value, page: 1 })}
            className={(plan ?? "") === f.value ? "on" : undefined}
            aria-current={(plan ?? "") === f.value ? "true" : undefined}
          >
            {f.label}
          </a>
        ))}
      </div>
      <div className="gravity-admin-tabs" aria-label="按订阅状态筛选">
        {STATUS_FILTERS.map((f) => (
          <a
            key={f.value || "all-status"}
            href={linkTo({ status: f.value, page: 1 })}
            className={(status ?? "") === f.value ? "on" : undefined}
            aria-current={(status ?? "") === f.value ? "true" : undefined}
          >
            {f.label}
          </a>
        ))}
      </div>

      <div className="gravity-admin-panel"><h3>用户档案</h3><p className="gravity-admin-note">订阅、到期时间与账号状态分别记录。</p>
        {items.length > 0 ? (
          <div className="console-table-scroll" tabIndex={0} role="region" aria-label="数据表格，可横向与纵向滚动"><table className="gravity-admin-table">
            <thead>
              <tr>
                <th>邮箱</th>
                <th>档位</th>
                <th>订阅状态</th>
                <th>到期</th>
                <th>注册</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((u) => (
                <tr key={u.id}>
                  <td>
                    <a className="gravity-admin-link" href={`/admin/users/${encodeURIComponent(u.id)}`}>
                      {u.email}
                    </a>
                  </td>
                  <td>
                    <span
                      className="gravity-admin-badge"
                      style={{ background: planBg(u.plan), color: planFg(u.plan) }}
                    >
                      {u.plan}
                    </span>
                  </td>
                  <td>{statusText(u.subscriptionStatus)}</td>
                  <td>{fmtDate(u.planRenewsAt)}</td>
                  <td>{fmtTime(u.createdAt)}</td>
                  <td style={{ textAlign: "right" }}>
                    <a className="gravity-admin-link" href={`/admin/users/${encodeURIComponent(u.id)}`}>
                      详情 →
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : (
          <p className="gravity-admin-empty">
            {query ? `没有匹配“${query}”${plan ? `且属于 ${plan} 档位` : ""}的用户。` : plan ? `该档位下暂无用户。` : "还没有用户注册。"}
          </p>
        )}
      </div>

      {/* 页码被夹回过(或本来就多页)都要给翻页条,否则停在越界页没路回去 */}
      {(page > 1 || totalPages > 1) && (
        <div className="gravity-admin-pager">
          <span>
            第 {page} / {totalPages} 页
          </span>
          {page > 1 ? (
            <a className="gravity-admin-mini-button" href={linkTo({ page: page - 1 })}>
              ← 上一页
            </a>
          ) : null}
          {page < totalPages ? (
            <a className="gravity-admin-mini-button" href={linkTo({ page: page + 1 })}>
              下一页 →
            </a>
          ) : null}
        </div>
      )}
      <div className="console-info-grid"><ConsoleDistribution rows={mrr.planBreakdown}/><section className="gravity-admin-panel"><h3>账号管理说明</h3><p className="gravity-admin-note">用户档案与媒体账号分别管理。进入用户详情可查看用量、账单和订阅；变更档位前请核对当前权益与到期时间。</p></section></div>
    </AdminShell>
  );
}
