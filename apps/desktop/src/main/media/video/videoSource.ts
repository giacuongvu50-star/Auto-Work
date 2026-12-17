import type { PlanTask, GeneratedContent } from "@gravity/core";

/** 来源由实际任务决定，不根据提示词或视频标题猜测。 */
export async function resolveVideoSource(taskId: string | undefined, getTask: (id: string) => Promise<PlanTask | null>, getContent?: (id: string) => Promise<GeneratedContent | null>): Promise<PlanTask | null> {
  if (taskId === undefined) return null;
  if (typeof taskId !== "string" || !taskId.trim()) throw new Error("缺少有效的来源任务");
  const task = await getTask(taskId);
  if (!task || ["published", "skipped"].includes(task.status)) throw new Error("来源任务已不存在或已结束，请重新打开任务后生成");
  const content = task.contentId && getContent ? await getContent(task.contentId) : null;
  const format = content?.taskId === task.id && content.channel === task.channel ? content.format : task.format;
  if (format !== "video_script") throw new Error("来源任务不是视频脚本，请先为本任务生成视频脚本");
  return { ...task, format };
}
