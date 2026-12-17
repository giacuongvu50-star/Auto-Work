import { useEffect } from 'react';

/** 只响应已保存的新计划，不把普通刷新、取消或旧工作空间事件当作成功。 */
export function usePlanCreatedNavigation(profileId: string | undefined, openTasks: () => void) {
  useEffect(() => window.gravity.plan.onCreated(event => {
    if (profileId && event.profileId === profileId) openTasks();
  }), [profileId, openTasks]);
}
