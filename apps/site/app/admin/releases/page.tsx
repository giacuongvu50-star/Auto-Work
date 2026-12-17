import OperationConfirmation from "@/components/admin/OperationConfirmation";
import AdminSubmitButton from "@/components/admin/AdminSubmitButton";
import { ConsoleMetrics } from "@/components/admin/ConsoleSections";
import { Package } from "lucide-react";
import AdminShell, { AdminTip } from "@/components/admin/AdminShell";
import { fmtDateTime, fmtTime } from "@/lib/admin/format";
import {
  pauseReleaseAction,
  publishReleaseAction,
  rollbackReleaseAction,
  setUpdatePolicyAction,
} from "@/lib/admin/actions";
import { normalizeSearchParams, recordLink, type RawSearchParams } from "@/lib/admin/records";
import { requireAdminSession } from "@/lib/admin/session";
import { getUpdatePolicy, listReleases, releasesRoot, type ReleaseRow } from "@/lib/updates/repo";

export const metadata = {
  title: "版本下发 · 引力场 Gravity 控制台",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const STATUS_LABELS: Record<string, string> = {
  draft: "待下发",
  active: "已下发",
  paused: "已暂停",
  superseded: "已被取代",
};

const PLATFORM_LABELS: Record<string, string> = { mac: "macOS", win: "Windows", linux: "Linux" };

const ERROR_TIPS: Record<string, string> = {
  missing: "缺少版本号。",
  incomplete_release: "新版本的平台、架构或渠道包体尚未齐全，已保留当前版本；请补齐后再下发。",
  not_found: "该版本没有可下发的记录(记录可能已被取代)。",
  not_active: "该版本当前不是「已下发」状态,无法暂停。",
  no_active: "当前没有已下发的版本,无从回滚。",
  no_previous: "没有可回退的历史版本 —— 回滚只能退到曾经下发过的版本。",
  policy: "策略保存失败:最低版本要形如 0.3.0,强度只能是 hard / soft。",
};

function fmtSize(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 把记录按版本聚合:一个版本会横跨多平台多架构(如 mac 的 arm64 + x64) */
function groupByVersion(rows: ReleaseRow[]): Array<{ version: string; rows: ReleaseRow[] }> {
  const map = new Map<string, ReleaseRow[]>();
  for (const r of rows) {
    const list = map.get(r.version) ?? [];
    list.push(r);
    map.set(r.version, list);
  }
  return Array.from(map.entries()).map(([version, list]) => ({ version, rows: list }));
}

export default async function AdminReleasesPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const sp = normalizeSearchParams(await searchParams);
  await requireAdminSession(recordLink("/admin/releases",sp,{}));

  const [rows, policy] = await Promise.all([listReleases(), getUpdatePolicy()]);
  const groups = groupByVersion(rows);
  const activeVersion = rows.find((r) => r.status === "active")?.version ?? null;

  return (
    <AdminShell
      section="releases"
      eyebrow="RELEASES"
      title="版本下发"
      subtitle="登记待下发的安装包、决定对谁可见,以及强制更新的最低可用版本。"
      badge={activeVersion ? `当前下发 ${activeVersion}` : "尚未下发任何版本"}
    >
      {sp.ok === "published" && <AdminTip>✓ 已下发。客户端下次检查更新即可看到。</AdminTip>}
      {sp.ok === "paused" && (
        <AdminTip>✓ 已暂停。<strong>已经升级上去的客户端不会退回</strong>,只是没升的看不到它了。</AdminTip>
      )}
      {sp.ok === "rolledback" && (
        <AdminTip>✓ 已把下发版本指回上一个版本(同样只对「还没升级」的客户端生效)。</AdminTip>
      )}
      {sp.ok === "policy" && <AdminTip>✓ 强制更新策略已保存。</AdminTip>}
      {sp.error && <AdminTip tone="error">{sp.error === "preview" ? "预览已过期或配置发生变化，请重新预览后确认；本次修改未保存。" : ERROR_TIPS[sp.error] ?? `操作失败:${sp.error}`}</AdminTip>}

      <section className="gravity-admin-panel console-release-banner"><span><Package size={40}/></span><div><p>当前下发版本</p><h2>Gravity Desktop <strong>{activeVersion??"尚未下发"}</strong></h2><p>安装包、平台架构与更新范围分别管理。</p></div></section>
      <ConsoleMetrics items={[{label:"已登记版本",value:groups.length,note:"按版本号去重",icon:"package"},{label:"安装包",value:rows.length,note:"全部已登记包记录",icon:"boxes"},{label:"当前下发包",value:rows.filter(r=>r.status==="active").length,note:"客户端可获取的安装包",icon:"rocket"},{label:"待下发包",value:rows.filter(r=>r.status==="draft").length,note:"完成确认后下发",icon:"fileClock"}]}/>
      <p className="gravity-admin-note">当前未接入客户端版本覆盖率与下载成功率统计。</p>
      {/* 版本列表 */}
      {groups.length === 0 ? (
        <div className="gravity-admin-panel">
          <h3>版本列表</h3>
          <div className="console-empty-guide">
            <p className="gravity-admin-note">
              还没有登记任何版本。CI 打完包后推到这里并调用登记接口（<code>docs/29 §5.1</code>）：
            </p>
            <pre className="console-code-block">
              <code>{`rsync -av dist/*.dmg dist/*.zip ${releasesRoot()}/<版本>/mac/
rsync -av dist/*.exe dist/*.blockmap dist/latest.yml ${releasesRoot()}/<版本>/win/
curl -X POST -H "x-release-token: $RELEASE_TOKEN" -d '{"version":"0.3.0","platform":"mac|win",...}' /api/v1/admin/releases/register`}</code>
            </pre>
          </div>
        </div>
      ) : (
        groups.map((g) => {
          const statuses = new Set(g.rows.map((r) => r.status));
          const versionStatus = statuses.has("active")
            ? "active"
            : statuses.has("paused")
              ? "paused"
              : statuses.has("draft")
                ? "draft"
                : "superseded";
          const canPublish = versionStatus !== "active" && versionStatus !== "superseded";
          const platforms = new Set(g.rows.map((r) => r.platform));
          const hasMac = platforms.has("mac");
          const hasWin = platforms.has("win");
          const hasLinux = platforms.has("linux");
          return (
            <div className="gravity-admin-panel" key={g.version}>
              <div className="gravity-admin-section-title" style={{ margin: "0 0 12px" }}>
                <div>
                  <span>{g.version}</span>
                  <small>
                    {g.rows.length} 个包 · 登记于 {fmtTime(g.rows[0]?.createdAt ?? null)}
                  </small>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "6px" }}>
                    <span
                      className="gravity-admin-badge"
                      style={
                        hasMac
                          ? { background: "#dcfce7", color: "#166534" }
                          : { background: "#fef3c7", color: "#92400e" }
                      }
                    >
                      macOS {hasMac ? "✓ 已就绪" : "缺失"}
                    </span>
                    <span
                      className="gravity-admin-badge"
                      style={
                        hasWin
                          ? { background: "#dcfce7", color: "#166534" }
                          : { background: "#fef3c7", color: "#92400e" }
                      }
                    >
                      Windows {hasWin ? "✓ 已就绪" : "缺失"}
                    </span>
                    {hasLinux && (
                      <span
                        className="gravity-admin-badge"
                        style={{ background: "#dcfce7", color: "#166534" }}
                      >
                        Linux ✓ 已就绪
                      </span>
                    )}
                  </div>
                </div>
                <b>{STATUS_LABELS[versionStatus]}</b>
              </div>

              <div className="console-table-scroll" tabIndex={0} role="region" aria-label="数据表格，可横向与纵向滚动"><table className="gravity-admin-table">
                <thead>
                  <tr>
                    <th>平台</th>
                    <th>架构</th>
                    <th>文件</th>
                    <th>大小</th>
                    <th>sha512</th>
                    <th>状态</th>
                    <th>下发时间</th>
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((r) => (
                    <tr key={r.id}>
                      <td>{PLATFORM_LABELS[r.platform] ?? r.platform}</td>
                      <td>{r.arch}</td>
                      <td className="gravity-admin-mono">{r.filename}</td>
                      <td>{fmtSize(r.sizeBytes)}</td>
                      <td className="gravity-admin-mono" title={r.sha512}>
                        {r.sha512.slice(0, 10)}…
                      </td>
                      <td>{STATUS_LABELS[r.status] ?? r.status}</td>
                      <td>{fmtDateTime(r.releasedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>

              <div className="gravity-admin-row-actions" style={{ marginTop: 12 }}>
                {canPublish && (
                  <form action={publishReleaseAction}>
                    <input type="hidden" name="version" value={g.version} />
                    <AdminSubmitButton className="gravity-admin-mini-button">
                      {versionStatus === "paused" ? "恢复下发" : "下发"}
                    </AdminSubmitButton>
                  </form>
                )}
                {versionStatus === "active" && (
                  <form action={pauseReleaseAction}>
                    <input type="hidden" name="version" value={g.version} />
                    <AdminSubmitButton className="gravity-admin-mini-button">
                      暂停下发
                    </AdminSubmitButton>
                  </form>
                )}
              </div>
            </div>
          );
        })
      )}

      {/* 客户端地址 */}
      <div className="gravity-admin-panel">
        <h3>客户端更新源</h3>
        <p className="gravity-admin-note">
          客户端(electron-updater generic provider)按平台取这三条;包体由 Caddy 直接托管,
          不经过 Node:
        </p>
        <ul className="gravity-admin-bars" style={{ gap: 6 }}>
          <li>
            <span>macOS</span>
            <code className="gravity-admin-mono">/updates/mac/latest-mac.yml</code>
          </li>
          <li>
            <span>Windows</span>
            <code className="gravity-admin-mono">/updates/win/latest.yml</code>
          </li>
          <li>
            <span>Linux</span>
            <code className="gravity-admin-mono">/updates/linux/latest-linux.yml</code>
          </li>
        </ul>
      </div>
      <div className="console-info-grid"><section className="gravity-admin-panel"><h3>下发前确认</h3><div className="console-check-list"><p>核对版本号、平台与处理器架构。</p><p>检查安装包大小、校验值与下载地址。</p><p>确认下发范围与最低可用版本，再执行发布。</p></div></section><section className="gravity-admin-panel"><h3>更新与回滚</h3><p className="gravity-admin-note">暂停和回滚改变后续更新清单。已经安装新版本的客户端不会自动降级，请在发布前核对兼容性。</p></section></div>
      <details id="update-policy" className="console-content-editor"><summary>更新策略与版本回滚</summary>      {/* 当前状态 */}
      <div className="gravity-admin-panel console-release-hero">
        <h3>当前下发版本</h3>
        <p className="gravity-admin-note">
          客户端只认我们自己的更新源:清单由本页状态**实时渲染**,所以「暂停 / 回滚」立即生效,
          不需要去动磁盘上的文件。
        </p>
        <div className="gravity-admin-kv">
          <dt>已下发版本</dt>
          <dd>{activeVersion ?? "—(客户端暂时查不到任何更新)"}</dd>
          <dt>最低可用版本</dt>
          <dd>
            {policy.minimumSupportedVersion}({policy.enforce === "hard" ? "强制:低于它阻断使用" : "软提示:可跳过"})
          </dd>
          <dt>包体目录</dt>
          <dd className="gravity-admin-mono">{releasesRoot()}</dd>
        </div>
        <div style={{ marginTop: 14 }}>
          <form action={rollbackReleaseAction}>
            <AdminSubmitButton className="gravity-admin-mini-button" confirmMessage="确认将下发清单回退到上一个版本？已升级的客户端不会自动降级。" confirmLabel="确认回滚">
              回滚到上一个版本
            </AdminSubmitButton>
          </form>
          <p className="gravity-admin-note" style={{ marginTop: 8 }}>
            ⚠️ 回滚**只能止血**:已经把新版本装上去的客户端不会自动降级,只能等下一个正式版本覆盖。
          </p>
        </div>
      </div>

      {/* 强制更新策略 */}
      <div className="gravity-admin-panel">
        <h3>强制更新策略</h3>
        <p className="gravity-admin-note">
          客户端启动时读 <code>/api/v1/updates/policy</code>;`hard` 时低于最低可用版本会阻断主流程,
          只留「立即升级」。修安全漏洞 / 协议不兼容时用。
        </p>
        <form data-admin-draft="update-policy" data-admin-fields="minimumSupportedVersion,enforce,message" action={setUpdatePolicyAction} className="gravity-admin-inline-form">
          <label>
            最低可用版本
            <input name="minimumSupportedVersion" defaultValue={policy.minimumSupportedVersion} placeholder="0.0.0" required maxLength={100} />
          </label>
          <label>
            强度
            <select name="enforce" defaultValue={policy.enforce}>
              <option value="hard">阻止旧版本使用</option>
              <option value="soft">提醒升级</option>
            </select>
          </label>
          <label>
            提示文案(可留空)
            <input name="message" defaultValue={policy.message} placeholder="如:本版本已停止服务,请升级后继续使用" maxLength={1000} />
          </label>
          <OperationConfirmation kind="policy" label="预览并保存策略"/>
        </form>
      </div>

</details>
    </AdminShell>
  );
}
