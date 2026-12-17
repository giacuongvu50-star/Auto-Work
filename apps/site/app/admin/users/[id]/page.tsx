import AdminSubmitButton from "@/components/admin/AdminSubmitButton";
import { notFound } from "next/navigation";
import AdminShell, { AdminTip } from "@/components/admin/AdminShell";
import { changeUserPlanAction } from "@/lib/admin/actions";
import {
  fmtDate,
  fmtDateTime,
  fmtMoney,
  fmtTime,
  fmtTokens,
  kindText,
  planBg,
  planFg,
  statusText,
} from "@/lib/admin/format";
import { getPlanOptions, getUserDetail } from "@/lib/admin/queries";
import { normalizeSearchParams, recordLink, type RawSearchParams } from "@/lib/admin/records";
import { requireAdminSession } from "@/lib/admin/session";

export const metadata = {
  title: "用户详情 · 引力场 Gravity 控制台",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function AdminUserDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const { id } = await params;
  const sp = normalizeSearchParams(await searchParams);
  await requireAdminSession(recordLink(`/admin/users/${encodeURIComponent(id)}`,sp,{}));

  const [detail, planOptions] = await Promise.all([getUserDetail(id), getPlanOptions()]);
  if (!detail) notFound();

  const { user, plan, subscriptions: subs, usageThisMonth, invoices: inv } = detail;
  const quota = (plan?.monthlyQuota ?? {}) as Record<string, number>;

  // 配额行 = 档位定义的 kind ∪ 本月实际用到的 kind(没定义上限的只能看用量)
  const usageByKind = new Map(usageThisMonth.map((u) => [u.kind, u]));
  const kinds = Array.from(
    new Set([
      ...Object.keys(quota).map((k) => k.replace(/_tokens$/, "")),
      ...usageThisMonth.map((u) => u.kind),
    ]),
  );

  return (
    <AdminShell
      section="users"
      eyebrow="USER"
      title={user.email}
      subtitle="账号、订阅、本月用量与账单;改档位只动 users.plan,不影响已出账单。"
      badge={user.plan.toUpperCase()}
    >
      {sp.ok === "plan" && (
        <AdminTip>
          ✓ 档位已更新。配额上限会在该用户下次调用时按新档位自动同步(tenant_quotas)。
        </AdminTip>
      )}
      {sp.error === "plan" && (
        <AdminTip tone="error">
          改档位失败:目标档位不在 plans 表里,或用户已不存在。本次修改未生效。
        </AdminTip>
      )}

      <div className="gravity-admin-grid-2">
        <section className="gravity-admin-panel">
          <h3>账号信息</h3>
          <dl className="gravity-admin-kv">
            <dt>用户 ID</dt>
            <dd className="gravity-admin-mono">{user.id}</dd>
            <dt>邮箱</dt>
            <dd>{user.email}</dd>
            <dt>账单位邮箱</dt>
            <dd>{user.billingEmail ?? "—"}</dd>
            <dt>当前档位</dt>
            <dd>
              <span
                className="gravity-admin-badge"
                style={{ background: planBg(user.plan), color: planFg(user.plan) }}
              >
                {user.plan}
              </span>
              {plan ? `　${plan.displayName} · ${fmtMoney(plan.priceCents)}/月` : "　(plans 表无此档位)"}
            </dd>
            <dt>订阅状态</dt>
            <dd>{statusText(user.subscriptionStatus)}</dd>
            <dt>到期时间</dt>
            <dd>{fmtDateTime(user.planRenewsAt)}</dd>
            <dt>注册时间</dt>
            <dd>
              {fmtDateTime(user.createdAt)}({fmtTime(user.createdAt)})
            </dd>
          </dl>
        </section>

        <section className="gravity-admin-panel">
          <h3>改档位</h3>
          <p className="gravity-admin-note">
            客服补偿 / 人工介入用。只改 <code>users.plan</code>,不生成账单、不改订阅状态。
            概览与收入页的 MRR /「档位分布」统计的是 <code>subscriptions</code>,不受这里影响 ——
            免费用户本来就没有订阅行,改档位不会让它出现在分布里。
          </p>
          <form data-admin-draft={`user-plan:${user.id}`} data-admin-fields="plan" action={changeUserPlanAction} className="gravity-admin-inline-form">
            <input type="hidden" name="userId" value={user.id} />
            <label>
              目标档位
              <select name="plan" defaultValue={user.plan}>
                {planOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName}({fmtMoney(p.priceCents)}/月)
                  </option>
                ))}
                {/* 当前档位若已下架(active=false),补一个选项避免表单提交旧值 */}
                {planOptions.every((p) => p.id !== user.plan) && (
                  <option value={user.plan}>{user.plan}(当前)</option>
                )}
              </select>
            </label>
            <AdminSubmitButton className="gravity-primary-button">
              保存
            </AdminSubmitButton>
          </form>
        </section>
      </div>

      <section className="gravity-admin-panel">
        <h3>本月用量 / 配额</h3>
        <p className="gravity-admin-note">
          UTC 自然月(与配额周期同口径),数据来自 <code>usage_records</code> 聚合;上限取当前档位的{" "}
          <code>monthly_quota</code>。已发生的 tenant_quotas 计数不因改档位回溯。
        </p>
        {kinds.length > 0 ? (
          <div className="console-table-scroll" tabIndex={0} role="region" aria-label="数据表格，可横向与纵向滚动"><table className="gravity-admin-table">
            <thead>
              <tr>
                <th>类型</th>
                <th>本月用量</th>
                <th>档位上限</th>
                <th style={{ width: 180 }}>占比</th>
                <th>调用次数</th>
              </tr>
            </thead>
            <tbody>
              {kinds.map((kind) => {
                const used = usageByKind.get(kind)?.totalTokens ?? 0;
                const calls = usageByKind.get(kind)?.calls ?? 0;
                const limit = quota[`${kind}_tokens`];
                // limit === 0 是「该档位不给这个额度」(如 Free 的 llm_pro_tokens=0),
                // 与「档位没定义这个 kind」不是一回事,别都显示成「—」。
                const pct =
                  limit === undefined
                    ? null
                    : limit > 0
                      ? Math.min(100, Math.round((used / limit) * 100))
                      : used > 0
                        ? 100
                        : 0;
                return (
                  <tr key={kind}>
                    <td>{kindText(kind)}</td>
                    <td>{fmtTokens(used)}</td>
                    <td>
                      {limit === undefined
                        ? "—"
                        : limit === 0
                          ? "0(该档位无此额度)"
                          : fmtTokens(limit)}
                    </td>
                    <td>
                      {pct === null ? (
                        "—"
                      ) : (
                        <div className="console-meter-cell">
                          <div className="gravity-admin-meter" title={`${pct}%`}>
                            <i
                              style={{ width: `${pct}%` }}
                              className={pct >= 80 ? "is-warn" : undefined}
                            />
                          </div>
                          <span>{pct}%</span>
                        </div>
                      )}
                    </td>
                    <td>{calls}</td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        ) : (
          <p className="gravity-admin-empty">本月还没有用量记录。</p>
        )}
      </section>

      <section className="gravity-admin-panel">
        <h3>订阅记录(最近 5 条)</h3>
        {subs.length > 0 ? (
          <div className="console-table-scroll" tabIndex={0} role="region" aria-label="数据表格，可横向与纵向滚动"><table className="gravity-admin-table">
            <thead>
              <tr>
                <th>订阅 ID</th>
                <th>档位</th>
                <th>状态</th>
                <th>当前周期</th>
                <th>期末取消</th>
                <th>创建</th>
              </tr>
            </thead>
            <tbody>
              {subs.map((s) => (
                <tr key={s.id}>
                  <td className="gravity-admin-mono">{s.id}</td>
                  <td>{s.planId}</td>
                  <td>{statusText(s.status)}</td>
                  <td>
                    {fmtDate(s.currentPeriodStart)} → {fmtDate(s.currentPeriodEnd)}
                  </td>
                  <td>{s.cancelAtPeriodEnd ? "是" : "否"}</td>
                  <td>{fmtTime(s.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : (
          <p className="gravity-admin-empty">没有订阅记录(免费用户)。</p>
        )}
      </section>

      <section className="gravity-admin-panel">
        <h3>账单(最近 10 张)</h3>
        {inv.length > 0 ? (
          <div className="console-table-scroll" tabIndex={0} role="region" aria-label="数据表格，可横向与纵向滚动"><table className="gravity-admin-table">
            <thead>
              <tr>
                <th>账单 ID</th>
                <th>账期</th>
                <th>金额</th>
                <th>状态</th>
                <th>出账</th>
                <th>支付</th>
              </tr>
            </thead>
            <tbody>
              {inv.map((i) => (
                <tr key={i.id}>
                  <td className="gravity-admin-mono">{i.id}</td>
                  <td>
                    {fmtDate(i.periodStart)} → {fmtDate(i.periodEnd)}
                  </td>
                  <td>{fmtMoney(i.totalCents)}</td>
                  <td>{statusText(i.status)}</td>
                  <td>{fmtDate(i.issuedAt)}</td>
                  <td>{fmtDate(i.paidAt)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : (
          <p className="gravity-admin-empty">还没有账单。</p>
        )}
      </section>
    </AdminShell>
  );
}
