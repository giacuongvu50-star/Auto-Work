// 引力场 Gravity · 自动发布 job 状态徽章(评审 #177)
//
// 状态 → 标签 / variant 的映射在 publishJobStatus.ts(拆出去是为了能单测)。

import { Badge } from "@/components/ui/badge";
import { jobStatusView } from "./publishJobStatus";

export function JobStatusBadge({ status }: { status: string }) {
  const { variant, label } = jobStatusView(status);
  return <Badge variant={variant}>{label}</Badge>;
}
