import { useCallback, useEffect, useRef, useState } from 'react';
import type { Asset, GeneratedContent, Plan, PlanTask } from '@gravity/core';

export interface OverviewData {
  profileId: string;
  bundle: { plan: Plan; tasks: PlanTask[] } | null;
  contents: GeneratedContent[];
  assets: Asset[];
  errors: string[];
  planFailed: boolean;
}

/** Every request belongs to one workspace and one refresh revision. Never display a late result. */
export function useWorkbenchOverview(profileId: string, active: boolean) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    if (!active) return;
    const current = ++revision.current;
    setLoading(true);
    const [plan, contents, assets] = await Promise.allSettled([
      Promise.resolve().then(() => window.gravity.plan.get()),
      Promise.resolve().then(() => window.gravity.content.list()),
      Promise.resolve().then(() => window.gravity.assets.list()),
    ]);
    if (revision.current !== current) return;
    const errors: string[] = [];
    [plan, contents, assets].forEach((result, index) => {
      if (result.status === 'rejected') errors.push(`${['计划', '作品', '封面素材'][index]}读取失败：${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
    });
    const raw = plan.status === 'fulfilled' ? plan.value as OverviewData['bundle'] : null;
    const mismatch = !!raw?.plan.profileId && raw.plan.profileId !== profileId;
    if (mismatch) errors.push('工作空间正在切换，请重新读取计划。');
    setData({ profileId, bundle: mismatch ? null : raw && { ...raw, tasks: raw.tasks.filter(t => !t.profileId || t.profileId === profileId) },
      contents: contents.status === 'fulfilled' ? (contents.value as GeneratedContent[]).filter(c => !c.profileId || c.profileId === profileId) : [],
      assets: assets.status === 'fulfilled' ? assets.value as Asset[] : [], errors, planFailed: plan.status === 'rejected' || mismatch });
    setLoading(false);
  }, [profileId, active]);
  useEffect(() => {
    if (!active) return;
    void refresh();
    const offPlan = window.gravity.plan.onEvent(() => void refresh());
    const offPublish = window.gravity.publish.subscribe(() => void refresh());
    const offChat = window.gravity.chat.onEvent(event => { if (event.type === 'state-changed' || event.type === 'done') void refresh(); });
    const focus = () => void refresh();
    window.addEventListener('focus', focus);
    return () => { revision.current++; offPlan(); offPublish(); offChat(); window.removeEventListener('focus', focus); };
  }, [active, refresh]);
  return { data: data?.profileId === profileId ? data : null, loading, refresh };
}
