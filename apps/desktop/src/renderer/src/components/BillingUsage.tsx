import type { BillingUsageItem } from "../../../main/apiClient";
import type { LocalMonthlyUsage } from "../../../main/media/usage/localUsage";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";

const labels: Record<string, string> = {
  llm_flash: "内容与计划", llm_pro: "诊断与策略",
  image_gen: "图片生成", video_gen: "视频生成", platform_publish: "平台发布",
};

export default function BillingUsage({ quota, usage, loading, error, local, localError }: {
  quota: Record<string, number>; usage: BillingUsageItem[]; loading: boolean;
  error: string | null; local: LocalMonthlyUsage | null; localError: string | null;
}) {
  const kinds = [...new Set(["llm_flash", "llm_pro",
    ...Object.keys(quota).filter(key => key.endsWith("_tokens")).map(key => key.slice(0, -7)),
    ...usage.map(item => item.kind)])];
  return <Card className="gravity-billing-usage">
    <CardHeader className="pb-2">
      <CardTitle>本月用量 / 配额</CardTitle>
      <CardDescription className="text-xs">平台额度按 UTC 自然月重置。自有 Key 和本机生成单独统计。</CardDescription>
    </CardHeader>
    <CardContent className="space-y-5">
      <section aria-label="平台额度" className="space-y-3">
        <h3 className="text-sm font-semibold">平台额度</h3>
        {error && !loading && <p role="alert" className="text-sm text-destructive">平台用量加载失败：{error}。请点击页面右上角刷新重试。</p>}
        <div className="gravity-usage-grid">
          {kinds.map(kind => {
            const row = usage.find(item => item.kind === kind);
            const limit = quota[`${kind}_tokens`];
            const known = typeof limit === "number" && Number.isFinite(limit) && limit >= 0;
            const available = !loading && !error;
            const percent = available && known && limit > 0 ? Math.round((row?.totalTokens ?? 0) / limit * 100) : null;
            return <div key={kind} className="gravity-usage-tile space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>{labels[kind] ?? kind}</span>
                <span className="text-muted-foreground">{loading ? "正在读取…" : error ? "用量暂不可用" : `${row?.calls ?? 0} 次调用`}</span>
              </div>
              <p className="text-xs text-muted-foreground">{!known ? "配额暂不可用" : limit === 0 ? "当前套餐不含该项额度" : percent === null ? "套餐包含此项额度" : `已用 ${percent}% · 剩余 ${Math.max(0, 100 - percent)}%`}</p>
              {percent !== null && <div role="progressbar" aria-label={`${labels[kind] ?? kind}额度已用`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, percent)} className="h-2 overflow-hidden rounded-full bg-muted">
                <div className={`h-full rounded-full ${percent >= 80 ? "bg-amber-500" : "bg-primary"}`} style={{ width: `${Math.min(100, percent)}%` }} />
              </div>}
            </div>;
          })}
        </div>
        {!loading && !error && usage.length === 0 && <p className="text-xs text-muted-foreground">本月暂无平台计费调用记录。自有 Key 或本机生成不计入以上用量。</p>}
      </section>
      <section aria-label="本机生成记录" className="space-y-3 border-t pt-4">
        <h3 className="text-sm font-semibold">本机生成记录{local ? ` · ${local.month}` : ""}</h3>
        <p className="text-xs text-muted-foreground">按本地自然月汇总整台设备，包含不同账号的历史记录，不计入上方平台额度。</p>
        {loading ? <p role="status" className="text-sm">正在读取本机记录…</p>
          : localError ? <p role="alert" className="text-sm text-destructive">本机记录加载失败，请刷新重试。</p>
          : local && <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            {[
              ["自有 Key 图片生成", `${local.byokImages} 次`],
              ...(local.localImages ? [["历史本机生图", `${local.localImages} 次`]] : []),
              ["本机视频生成", `${local.videos} 次`],
              ["自有 Key 文字调用", `${local.byokTextCalls} 次（已记录）`],
            ].map(([label, value]) => <div key={label} className="space-y-1"><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>)}
          </dl>}
        <p className="text-xs text-muted-foreground">文字调用从本次更新起记录成功次数，包含平台不可用后的自有 Key 回退；此前记录无法补齐。本机次数不是第三方账单。</p>
      </section>
    </CardContent>
  </Card>;
}
