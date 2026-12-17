interface JobRecord { profileId: string; state: string; updatedAt: number; pages: { state: string; input?: unknown }[] }

/** 每个档案保留最近 200 条已结束记录；可恢复或正在运行的任务始终保留。 */
export function retainJobs<T extends JobRecord>(jobs: T[], limit = 200): { kept: T[]; removed: T[] } {
  const counts = new Map<string, number>();
  const remove = new Set<T>();
  for (const job of [...jobs].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (!["succeeded", "cancelled"].includes(job.state) || job.pages.some(p => p.state === "running")) continue;
    const count = (counts.get(job.profileId) ?? 0) + 1; counts.set(job.profileId, count);
    if (count > limit) remove.add(job);
  }
  return { kept: jobs.filter(job => !remove.has(job)), removed: jobs.filter(job => remove.has(job)) };
}

export function unusedReferenceSnapshots(kept: JobRecord[], removed: JobRecord[]): string[] {
  const references = (jobs: JobRecord[]) => jobs.flatMap(job => job.pages.map(page => (page.input && typeof page.input === "object" && "referenceSnapshot" in page.input ? page.input.referenceSnapshot : undefined)).filter((p): p is string => typeof p === "string"));
  const used = new Set(references(kept));
  return [...new Set(references(removed))].filter(path => !used.has(path));
}
