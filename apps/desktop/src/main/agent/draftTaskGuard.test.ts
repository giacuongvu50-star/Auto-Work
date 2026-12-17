import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanTask, PublishJob } from '@gravity/core';
const repo = vi.hoisted(() => ({ getActiveProfile: vi.fn(), getPlanTask: vi.fn(), getActivePlanBundle: vi.fn(), listJobsByStatus: vi.fn() }));
vi.mock('../repo', () => repo);
import { draftTaskError } from './draftTaskGuard';
const task = { id: 'task', status: 'review' } as PlanTask;
beforeEach(() => {
  repo.getActivePlanBundle.mockResolvedValue({ tasks: [task] });
  repo.listJobsByStatus.mockResolvedValue([]);
});
describe('发布受阻后的草稿修改', () => {
  it.each([false, true])('待处理发布允许改稿，保留旧发布快照和提交凭据：submitted=%s', async submitted => {
    const job = { taskId: task.id, status: 'waiting_user_action', payload: { title: '旧标题', extension: submitted ? { submittedAt: 123 } : undefined } } as PublishJob;
    const before = JSON.stringify(job);
    repo.listJobsByStatus.mockResolvedValue([job]);
    expect(await draftTaskError(task)).toBeNull();
    expect(await draftTaskError({ ...task, status: 'generating' }, true)).toBeNull();
    expect(JSON.stringify(job)).toBe(before);
    expect(repo.listJobsByStatus).toHaveBeenCalledWith(['queued', 'uploading', 'platform_reviewing', 'failed_retry']);
  });
  it.each(['queued', 'uploading', 'platform_reviewing', 'failed_retry'] as const)('%s 仍拦截改稿', async status => {
    repo.listJobsByStatus.mockResolvedValue([{ taskId: task.id, status }]);
    expect(await draftTaskError(task)).toContain('发布流程');
  });
  it('其他任务的发布不锁住当前草稿', async () => {
    repo.listJobsByStatus.mockResolvedValue([{ taskId: 'other', status: 'uploading' }]);
    expect(await draftTaskError(task)).toBeNull();
  });
  it.each(['published', 'skipped', 'generating'] as const)('%s 仍不可改稿', async status => {
    expect(await draftTaskError({ ...task, status })).not.toBeNull();
  });
  it('档案切换后不能修改旧任务', async () => {
    repo.getActivePlanBundle.mockResolvedValue({ tasks: [] });
    expect(await draftTaskError(task)).toContain('当前档案');
  });
});

describe('独立创作隔离',()=>{
 it('没有发布计划也能编辑已保存的本档案作品',async()=>{
  const work={...task,planId:'creation:p'};
  repo.getActiveProfile.mockResolvedValue({id:'p'});repo.getPlanTask.mockResolvedValue(work);repo.getActivePlanBundle.mockResolvedValue(null);
  expect(await draftTaskError(work)).toBeNull();
 });
 it('不能通过伪造独立作品编号访问其他档案',async()=>{
  repo.getActiveProfile.mockResolvedValue({id:'other'});repo.getPlanTask.mockResolvedValue(null);
  expect(await draftTaskError({...task,planId:'creation:p'})).toContain('工作空间');
 });
});
