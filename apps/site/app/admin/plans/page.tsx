import AdminSubmitButton from "@/components/admin/AdminSubmitButton";
import AdminShell, { AdminTip } from "@/components/admin/AdminShell";
import { setPlanEntitlementAction, togglePlanActiveAction } from "@/lib/admin/actions";
import { fmtMoney, fmtTime } from "@/lib/admin/format";
import { getPlanEntitlements } from "@/lib/admin/queries";
import { normalizeSearchParams, recordLink, type RawSearchParams } from "@/lib/admin/records";
import { requireAdminSession } from "@/lib/admin/session";
import { ACTIVE_FIELD, ENTITLEMENT_FIELDS } from "@/lib/billing/entitlements";

export const metadata = {
  title: "档位权益 · 引力场 Gravity 控制台",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** 字段的中文名 + 一句话说明 —— 改的人得知道这个数字约束的是什么 */
const FIELD_LABELS: Record<string, { label: string; hint: string }> = {
  taskImageRequestLimit: {label:"单任务绘图请求上限",hint:"按任务累计，切换方案、重做和重启不清零；失败及结果未知请求也计入，自动修复同时计入。由客户端执行。"},
  taskImageRepairLimit: {label:"单任务自动修复上限",hint:"绘图请求中的自动修复次数；不替代每天图片张数额度。由客户端执行。"},
  maxProfiles: { label: "档案数", hint: "可建的产品 / 账号档案上限" },
  maxAccounts: { label: "绑定账号数", hint: "可绑定的平台账号上限(只算账号中心)" },
  monthlyPublishLimit: { label: "每月发布条数", hint: "每个自然月能发起的发布任务上限" },
  imageDailyQuota: {
    label: "每天图片张数",
    hint: "平台代理在提交前预扣每日图片额度；离线自有 Key 由客户端计数。",
  },
  videoDailyQuota: {
    label: "每天视频条数",
    hint: "每版试片成功交付计一次，重做成功另计；完整成片交付另计一次。失败、重复取回及中间分镜不扣。",
  },
};

export default async function AdminPlansPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const sp = normalizeSearchParams(await searchParams);
  await requireAdminSession(recordLink("/admin/plans",sp,{}));
  const plans = await getPlanEntitlements();

  const activeCount = plans.filter((p) => p.active).length;
  // 全站变更历史:追加式表,最新的在最前
  const history = plans
    .flatMap((p) => p.history.map((h) => ({ ...h, planName: p.displayName })))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 30);

  return (
    <AdminShell
      section="plans"
      eyebrow="商业化"
      title="档位权益"
      subtitle="集中维护套餐档位、使用额度与功能权益。"
      badge={`${activeCount} 个在售档位`}
    >
      {sp.ok === "saved" && <AdminTip>✓ 已保存。新的创建请求立刻按新上限拦。</AdminTip>}
      {sp.ok === "toggled" && <AdminTip>✓ 已更新在售状态。用户侧档位列表随之变化。</AdminTip>}
      {sp.error === "value" && (
        <AdminTip tone="error">数值必须是不小于 0 的整数(留空表示恢复默认)。</AdminTip>
      )}
      {sp.error === "input" && <AdminTip tone="error">缺少档位或字段,请重试。</AdminTip>}
      {sp.error === "invalid" && <AdminTip tone="error">档位或字段不合法,或数值超出范围。</AdminTip>}

      <section className="console-section-intro"><div><h2>让每个档位的价值，一目了然。</h2><p>查看当前生效权益，修改额度或维护在售状态。</p></div><span>{plans.length} 个档位 · {activeCount} 个在售</span></section>
      <div className="console-plans">
      {plans.map((p) => (
        <section className="gravity-admin-panel" key={p.id}>
          <div className="gravity-admin-plan-head">
            <h3>{p.displayName}</h3>
            <span className="price">{fmtMoney(p.priceCents)}/月</span>
            <span className={`state ${p.active ? "is-on" : "is-off"}`}>
              {p.active ? "在售" : "已下架"}
            </span>
            <span className="spacer" />
            <form action={togglePlanActiveAction}>
              <input type="hidden" name="planId" value={p.id} />
              <input type="hidden" name="active" value={String(!p.active)} />
              <AdminSubmitButton className={`gravity-admin-row-action${p.active ? " is-danger" : ""}`}>
                {p.active ? "下架" : "重新上架"}
              </AdminSubmitButton>
            </form>
          </div>

          {p.overridden.includes(ACTIVE_FIELD) && (
            <p>
              <em className="gravity-admin-overridden">在售状态已覆写</em>{" "}
              <small>代码基线是「{p.active ? "下架" : "在售"}」以外的值,留空保存不会恢复它 —— 请用上面的按钮切换。</small>
            </p>
          )}

          <div className="console-plan-features">{ENTITLEMENT_FIELDS.map(field=><div key={field}><span>{FIELD_LABELS[field]?.label??field}</span><strong>{String((p.effective as Record<string,unknown>)[field]??"—")}</strong></div>)}</div>
          <details id={`plan-${p.id}`} className="console-plan-edit"><summary>编辑档位权益</summary><p className="gravity-admin-note">保存立即生效；留空保存恢复默认值。</p>
          <div className="console-plan-fields">
              {ENTITLEMENT_FIELDS.map((field) => {
                const meta = FIELD_LABELS[field];
                const isOverridden = p.overridden.includes(field);
                const value = (p.effective as Record<string, unknown>)[field];
                return (
                  <div className="console-plan-field" key={field}>
                    <div>
                      <strong>{meta?.label ?? field}</strong>
                      <br />
                      <small>{meta?.hint}</small>
                    </div>
                    <div>
                      <form data-admin-draft={`entitlement:${p.id}:${field}`} data-admin-fields="value,reason" action={setPlanEntitlementAction} className="gravity-admin-inline-form">
                        <input type="hidden" name="planId" value={p.id} />
                        <input type="hidden" name="field" value={field} />
                        <input
                          name="value"
                          defaultValue={typeof value === "number" ? String(value) : ""}
                          inputMode="numeric" pattern="[0-9]*"
                          placeholder="留空=默认"
                          aria-label={`${p.displayName} 的${meta?.label ?? field}`}
                        />
                        <AdminSubmitButton className="gravity-primary-button">
                          保存
                        </AdminSubmitButton>
                        {isOverridden && <em className="gravity-admin-overridden">已覆写</em>}
                      </form>
                    </div>
                  </div>
                );
              })}
          </div>
          </details>
        </section>
      ))}</div>

      <section className="gravity-admin-panel"><h3>权益生效规则</h3><div className="console-rules"><div><h4>按当前权益执行</h4><p>页面使用与服务端一致的额度配置，显示的是当前生效值。</p></div><div><h4>修改立即生效</h4><p>保存后影响后续请求；提交前请确认适用档位和使用上限。</p></div><div><h4>变更保留记录</h4><p>修改者、时间与内容保留在变更历史中；留空保存可恢复默认额度。</p></div></div></section>
      <section className="gravity-admin-panel">
        <h3>变更历史(最近 30 条)</h3>
        {history.length === 0 ? (
          <p>还没有覆写记录 —— 全部档位都在用代码里的基线值。</p>
        ) : (
          <div className="console-table-scroll" tabIndex={0} role="region" aria-label="数据表格，可横向与纵向滚动"><table className="gravity-admin-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>档位</th>
                <th>字段</th>
                <th>值</th>
                <th>操作者</th>
                <th>原因</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td>{fmtTime(h.createdAt)}</td>
                  <td>{h.planName}</td>
                  <td>{h.field === ACTIVE_FIELD ? "在售状态" : (FIELD_LABELS[h.field]?.label ?? h.field)}</td>
                  <td>{h.value === null ? "恢复默认" : String(h.value)}</td>
                  <td>{h.updatedByEmail}</td>
                  <td>{h.reason ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>
    </AdminShell>
  );
}
