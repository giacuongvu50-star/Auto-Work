import { useCallback, useEffect, useState } from 'react';
import type { GuideStage } from '@gravity/core';

/**
 * 作品工作区里的阶段判断复用主进程的同一份引导(docs/50 §3.1)。
 *
 * 不能只看 `task.status`：文案有了但视频还没做时，全局引导是 `media`，
 * 而任务详情仍会显示「审核通过」——两处各说各的，新手不知道该先做哪个。
 * 这里读取 `/workbench/guide` 的真实阶段，让「先素材后审核」只有一个口径。
 */
export function useTaskGuideStage(taskId: string, variantId?: string) {
  const [stage, setStage] = useState<GuideStage | undefined>(undefined);
  const refresh = useCallback(async () => {
    try {
      const guide = await window.gravity.workbench.guide({ taskId, ...(variantId ? { variantId } : {}) });
      setStage(guide.stage);
    } catch {
      // 引导暂时不可用时保留当前按钮，不因为一次读取失败把用户锁死
      setStage(undefined);
    }
  }, [taskId, variantId]);
  useEffect(() => {
    let alive = true;
    const run = () => { if (alive) void refresh(); };
    run();
    const offPlan = window.gravity.plan?.onEvent?.(run);
    const offChat = window.gravity.chat?.onEvent?.(run);
    const offMedia = window.gravity.mediaJobs?.onChanged?.(run);
    const offCreative = window.gravity.creative?.onChanged?.(run);
    const offPublish = window.gravity.publish?.subscribe?.(run);
    window.addEventListener('focus', run);
    return () => {
      alive = false;
      offPlan?.(); offChat?.(); offMedia?.(); offCreative?.(); offPublish?.();
      window.removeEventListener('focus', run);
    };
  }, [refresh]);
  return stage;
}
