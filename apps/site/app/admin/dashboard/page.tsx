import DownloadReview from "@/components/admin/DownloadReview";
import { downloadPrefixes } from "@/lib/admin/downloadPolicy";
import { Suspense } from "react";
import AdminPriority from "@/components/admin/AdminPriority";
import ConsoleSessionPanel from "@/components/admin/ConsoleSessionPanel";
import UserGrowthTrend from "@/components/admin/UserGrowthTrend";
import { ConsoleMetrics, ConsoleLinks } from "@/components/admin/ConsoleSections";
import { getConsoleOverview } from "@/lib/admin/consoleOverview";
import AdminShell, { AdminTip } from "@/components/admin/AdminShell";
import { fmtMoney, fmtTime, planBg, planFg, statusText } from "@/lib/admin/format";
import {
  getInvoiceStats,
  getMrrSummary,
  getOpsHealth,
  getOutboxStats,
  getPendingPrivacyCount,
  getRecentUsers,
} from "@/lib/admin/queries";
import { requireAdminSession } from "@/lib/admin/session";
import { getSiteContent } from "@/lib/content";

export const metadata = {
  title: "控制台概览 · 引力场 Gravity",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function AdminDashboard({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string; revoked?:string }>;
}) {
  const currentSession = await requireAdminSession();
  const content = await getSiteContent();
  const { saved, error, revoked } = await searchParams;

  // ---- M3 账号数据(并行 fetch,失败不阻塞页面)----
  const [mrr, recentUsers, outbox, invoiceStats, opsHealth, pendingPrivacy] = await Promise.allSettled([
    getMrrSummary(),
    getRecentUsers(10),
    getOutboxStats(),
    getInvoiceStats(),
    getOpsHealth(),
    getPendingPrivacyCount(),
  ]);

  const overview = await getConsoleOverview(30).catch(() => null);

  return (
    <AdminShell
      section="dashboard"
      eyebrow="CONTROL CENTER"
      title="概览"
      subtitle="商业化数据(产品 / 用户 / 收入 / 异常)与官网内容维护。"
      // 原先写死「服务运行正常」—— 一个无论 reality 如何都显示正常的指示灯。
      // 现在按 ops_events 推导(issue #343)。其余各页的 badge 本来也都是真实数据
      // (MRR / 积压 / 在售档位),这里原本是唯一的例外。
      badge={
        opsHealth.status !== "fulfilled"
          ? "健康数据不可用"
          : opsHealth.value.hasRecentFailure
            ? `近 ${opsHealth.value.windowHours}h 有 ${opsHealth.value.recentTotal} 次内部失败`
            : "已记录事件无近期失败"
      }
    >
      <Suspense fallback={<section className="gravity-admin-panel" role="status">正在汇总异常类别，其余数据可继续查看。</section>}><AdminPriority outbox={outbox.status==="fulfilled"?outbox.value:null} internalFailures={opsHealth.status==="fulfilled"?opsHealth.value.recentTotal:null}/></Suspense>
      {/* ============================================================ */}
      {/* M3 账号数据 */}
      {/* ============================================================ */}
      <ConsoleMetrics items={[{label:"用户总数",value:overview?.total??"—",note:overview?`本月新增 ${overview.newMonth} 位`:"用户数据暂不可用",icon:"users"},{label:"本月非模拟成功支付",value:overview?fmtMoney(overview.paidCents-overview.simulatedCents):"—",note:overview?`模拟成功支付 ${fmtMoney(overview.simulatedCents)}`:"支付数据暂不可用",icon:"wallet"},{label:"有效订阅账号",value:overview?.subscribed??"—",note:overview?`未来 7 天到期 ${overview.expiring} 位`:"订阅数据暂不可用",icon:"layers"},{label:"待发送告警",value:outbox.status==="fulfilled"?outbox.value.pending:"—",note:"发送状态不代表问题已解决",icon:"bell"}]}/>
      <div className="console-info-grid">{overview?<UserGrowthTrend values={overview.days.map(day=>({label:day.label,value:day.registrations}))}/>:<section className="gravity-admin-panel"><h3>用户新增</h3><p>数据暂不可用，请稍后刷新。</p></section>}<section className="gravity-admin-panel"><h3>运营待办</h3><div className="console-action-list"><a href="/admin/alerts"><div><strong>查看异常与投递队列</strong><p>{outbox.status==="fulfilled"?`${outbox.value.pending} 条待发送告警`:"告警数据暂不可用"}</p></div><span>查看 →</span></a><a href="/admin/billing"><div><strong>核对账单与收入</strong><p>{invoiceStats.status==="fulfilled"?`本月 ${invoiceStats.value.totalIssued} 张账单` : "账单数据暂不可用"}</p></div><span>查看 →</span></a><a href="/admin/privacy"><div><strong>人工注销合规待办</strong><p>{pendingPrivacy.status==="fulfilled"?(pendingPrivacy.value>0?`${pendingPrivacy.value} 条注销申请待处理`:"当前无待处理申请"):"注销申请暂不可用"}</p></div><span>处理 →</span></a><a href="/admin/ai"><div><strong>AI 模型服务与连通自检</strong><p>查看托管密钥配置并执行零成本连通探测</p></div><span>检查 →</span></a><a href="/admin/releases"><div><strong>确认版本交付</strong><p>查看 macOS / Windows 安装包、下发状态与更新策略</p></div><span>查看 →</span></a></div></section></div>
      <ConsoleLinks/>
      <details className="console-content-editor"><summary>订阅分布与最近注册用户</summary>
      <div className="gravity-admin-grid-2">
        {/* 套餐分布 */}
        <section className="gravity-admin-panel">
          <h3>套餐分布(活跃订阅)</h3>
          <p className="gravity-admin-note">按 active / past_due 订阅统计</p>
          {mrr.status !== "fulfilled" ? (
            <p className="gravity-admin-empty">查询失败,稍后刷新。</p>
          ) : mrr.value.planBreakdown.length > 0 ? (
            <ul className="gravity-admin-bars">
              {mrr.value.planBreakdown.map((p) => {
                const total = mrr.value.planBreakdown.reduce((s, x) => s + x.count, 0);
                const pct = total > 0 ? Math.round((p.count / total) * 100) : 0;
                return (
                  <li key={p.plan}>
                    <span>{p.plan}</span>
                    <div className="gravity-admin-meter">
                      <i style={{ width: `${pct}%` }} />
                    </div>
                    <b>
                      {p.count}({pct}%)
                    </b>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="gravity-admin-empty">暂无活跃订阅。</p>
          )}
        </section>

        {/* 最近 10 用户 */}
        <section className="gravity-admin-panel">
          <h3>
            最近 10 个用户{" "}
            <a className="gravity-admin-link" href="/admin/users">
              全部用户 →
            </a>
          </h3>
          <p className="gravity-admin-note">注册时间倒序</p>
          {recentUsers.status !== "fulfilled" ? (
            <p className="gravity-admin-empty">查询失败,稍后刷新。</p>
          ) : recentUsers.value.length > 0 ? (
            <div className="console-table-scroll" tabIndex={0} role="region" aria-label="数据表格，可横向与纵向滚动"><table className="gravity-admin-table">
              <thead>
                <tr>
                  <th>邮箱</th>
                  <th>套餐</th>
                  <th>订阅状态</th>
                  <th>注册</th>
                </tr>
              </thead>
              <tbody>
                {recentUsers.value.map((u) => (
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
                    <td>{fmtTime(u.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          ) : (
            <p className="gravity-admin-empty">暂无用户。</p>
          )}
        </section>
      </div>

      </details>
      {/* ============================================================ */}
      {/* 服务健康(issue #343) */}
      {/* ============================================================ */}
      <div className="gravity-admin-section-title">
        <div>
          <span>服务健康</span>
          <small>
            内部失败 —— 那些「不该让请求失败、只能落日志」的错误(近{" "}
            {opsHealth.status === "fulfilled" ? opsHealth.value.windowHours : 24} 小时)
          </small>
        </div>
        <b>OPS</b>
      </div>
      <section id="service-health" className="gravity-admin-panel">
        {opsHealth.status !== "fulfilled" ? (
          <p className="gravity-admin-empty">查询失败,稍后刷新。</p>
        ) : opsHealth.value.events.length === 0 ? (
          <>
            <p className="gravity-admin-empty">近 {opsHealth.value.windowHours} 小时没有记录到内部失败。</p>
            {/* 这句不是客套:一个「全绿」的指示灯最容易让人以为**全部**健康。
                它只覆盖**已接入的事件**,目前只有代理记账失败一项。 */}
            <p className="gravity-admin-note">
              注意它只覆盖已接入的事件(目前只有「代理调用没记上账」),不是全站健康检查 ——
              没接入的失败不在这里露面。接入新事件见 <code>lib/opsEvents.ts</code>。
            </p>
          </>
        ) : (
          <>
            <p className="gravity-admin-note">
              按事件类型聚合。「最近窗口」次数较多可能表示持续失败(不是「偶尔抖一下」),
              那才是要找根因的那种。
            </p>
            <div className="console-table-scroll" tabIndex={0} role="region" aria-label="数据表格，可横向与纵向滚动"><table className="gravity-admin-table">
              <thead>
                <tr>
                  <th>事件</th>
                  <th>最近窗口</th>
                  <th>近 {opsHealth.value.windowHours}h 合计</th>
                  <th>最近发生</th>
                  <th>最近一次的样子</th>
                </tr>
              </thead>
              <tbody>
                {opsHealth.value.events.map((e) => (
                  <tr key={e.kind}>
                    <td>
                      <code>{e.kind}</code>
                    </td>
                    <td>
                      <strong>{e.latestCount}</strong>
                    </td>
                    <td>{e.recentCount}</td>
                    <td>{fmtTime(e.lastSeenAt)}</td>
                    <td>
                      {/* 摘录用于定位根因(如 recordUsage_failed 的 err 一行)。
                          这里只做等宽展示,不再加工 —— 加工过的错误信息会丢掉线索。 */}
                      {e.sampleDetail ? (
                        <code className="gravity-admin-note">
                          {Object.entries(e.sampleDetail)
                            .map(([k, v]) => `${k}=${String(v)}`)
                            .join(" ")}
                        </code>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            <p className="gravity-admin-note">
              排查顺序：先按「最近一次的样子」定位根因，再补数据 —— 补完还在继续丢是最糟的顺序。
            </p>
          </>
        )}
      </section>

      {/* ============================================================ */}
      {/* 官网内容管理 */}
      {/* ============================================================ */}
      <div className="gravity-admin-section-title">
        <div>
          <span>官网内容</span>
          <small>修改后直接同步到公开页面(首页公告 / 下载链接)</small>
        </div>
        <b>PUBLIC SITE</b>
      </div>

      {saved && <AdminTip>✓ 已保存,官网首页 / 下载页即时生效。</AdminTip>}
      {error === "url" && (
        <AdminTip tone="error">下载链接不符合允许的来源，请核对下方规则。本次修改未保存。</AdminTip>
      )}
      {error === "save" && (
        <AdminTip tone="error">
          保存失败，内容或审计存储暂不可用。请核对当前内容后重试。
        </AdminTip>
      )}

      <details id="site-content" className="console-content-editor" open={error?.startsWith("download_")}><summary>编辑官网内容与下载链接</summary>
      <form data-admin-draft="site-content" data-admin-fields="announcement,version,downloadWinUrl,downloadMacUrl" className="gravity-admin-form gravity-admin-editor" action="/api/admin/content" method="post">
        <div className="gravity-admin-editor-title">
          <div>
            <span>内容配置</span>
            <small>当前客户端版本 {content.version}</small>
          </div>
          <b>PUBLIC SITE</b>
        </div>
        <label>
          首页公告(留空则不显示)
          <textarea name="announcement" rows={2} defaultValue={content.announcement} />
        </label>
        <label>
          客户端版本号
          <input name="version" defaultValue={content.version} />
        </label>
        <p className="gravity-admin-note console-download-sources">只允许以下 HTTPS 下载目录（可留空）：{downloadPrefixes().join("；")}。地址不能含查询参数或片段；新增来源请通过部署配置添加。</p>
        {error?.startsWith("download_")&&<p role="alert">{error.includes("_win_")?"Windows":"macOS"} 下载链接{error.endsWith("_source")?"不在允许的下载目录中":"格式无效，请使用不含账号、查询参数和片段的 HTTPS 安装包直链"}。本次修改未保存，请修改对应字段后重试。</p>}
        <label>
          Windows 下载链接(留空显示「即将发布」)
          <input name="downloadWinUrl" defaultValue={content.downloadWinUrl} placeholder="https://..." />
        </label>
        <label>
          macOS 下载链接(留空显示「即将发布」)
          <input name="downloadMacUrl" defaultValue={content.downloadMacUrl} placeholder="https://..." />
        </label>
        <DownloadReview current={content}/>
      </form></details>
      <ConsoleSessionPanel current={currentSession} revoked={revoked}/>
    </AdminShell>
  );
}
