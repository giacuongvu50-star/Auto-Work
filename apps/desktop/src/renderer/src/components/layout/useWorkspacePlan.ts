import { useEffect, useState } from "react";
import type { Plan, PlanTask } from "@gravity/core";

type PlanBundle = { plan: Plan; tasks: PlanTask[] };

/** Workspace counts follow the active profile, not the lifetime of the chat shell. */
export function useWorkspacePlan(profileId: string | undefined) {
  const [result, setResult] = useState<{ profileId: string; bundle: PlanBundle | null } | null>(null);

  useEffect(() => {
    if (!profileId) return;
    let disposed = false;
    let revision = 0;
    const refresh = async () => {
      const request = ++revision;
      try {
        const bundle = await window.gravity.plan.get() as PlanBundle | null;
        if (!disposed && request === revision) setResult({ profileId, bundle });
      } catch (error) {
        if (!disposed && request === revision) {
          setResult(null);
          console.warn("[gravity] 工作空间任务统计读取失败:", error);
        }
      }
    };
    const offPlan = window.gravity.plan.onEvent(() => void refresh());
    const offChat = window.gravity.chat.onEvent(event => {
      if (event.type === "state-changed") void refresh();
    });
    void refresh();
    return () => { disposed = true; offPlan(); offChat(); };
  }, [profileId]);

  return result?.profileId === profileId ? result?.bundle ?? null : null;
}
