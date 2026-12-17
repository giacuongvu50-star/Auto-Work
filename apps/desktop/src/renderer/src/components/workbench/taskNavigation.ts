export type TaskWorkspaceStage = 'copy' | 'media' | 'publish';

/**
 * 打开作品工作区时沿用的任务上下文。
 *
 * 2026-11-06 docs/50 Phase 2：审核中心、发布台账、数据中心都只做聚合/索引，
 * 单篇操作统一回到同一处。这里收敛原先散落在 App / 对话页 / 台账里的
 * localStorage 键名与事件，避免每个入口各写一份、慢慢漂移。
 */
export function rememberTaskNavigation(taskId: string, stage: TaskWorkspaceStage, variantId?: string) {
  const values: Array<[string, string]> = [
    [`task-stage:${taskId}`, stage],
    ...(variantId ? [[`task-variant:${taskId}`, variantId] as [string, string]] : []),
  ];
  for (const [key, value] of values) {
    const name = `gravity:workshop:${key}`;
    localStorage.setItem(name, value);
    window.dispatchEvent(new CustomEvent('gravity:workshop-memory-changed', { detail: name }));
  }
}
