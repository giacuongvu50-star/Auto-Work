import { useEffect, useState } from 'react';
import type { Page } from '@/components/layout/nav-data';
import { Button } from '@/components/ui/button';
import GrowthLearningPanel from '@/components/workbench/GrowthLearningPanel';
import DataCenter from './DataCenter';
import WeeklyReport from './WeeklyReport';

/** 指标、单作品复盘与周报统一归属数据中心。 */
export default function DataCenterModule({ page, onNavigate, taskRequest, onOpenTask, profileId }: {
  page: 'data' | 'weekly';
  onNavigate: (page: Page) => void;
  taskRequest?: { taskId: string; nonce: number; reviewRecordIds?: string[] } | null;
  onOpenTask?: (taskId: string) => void;
  profileId?: string;
}) {
  const [section, setSection] = useState<'metrics' | 'review'>(taskRequest?.reviewRecordIds ? 'review' : 'metrics');
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [reviewVersion, setReviewVersion] = useState(0);
  const [recordIds, setRecordIds] = useState(taskRequest?.reviewRecordIds);
  useEffect(() => {
    setSection(taskRequest?.reviewRecordIds ? 'review' : 'metrics');
    setRecordIds(taskRequest?.reviewRecordIds);
  }, [taskRequest?.nonce]);
  const reviewWork = async () => {
    if (!taskRequest || recordIds?.length !== 1 || reviewing) return;
    setReviewing(true); setReviewError('');
    try { await window.gravity.contentCampaign.review(taskRequest.taskId, recordIds[0]); setReviewVersion(v => v + 1); }
    catch (e) { setReviewError(e instanceof Error ? e.message : '复盘未完成，请重试'); }
    finally { setReviewing(false); }
  };
  const showMetrics = () => { setSection('metrics'); onNavigate('data'); };
  return <div>
    <nav className="gravity-page-tabs mx-7 mt-6" aria-label="数据中心模块">
      <button type="button" aria-current={page === 'data' && section === 'metrics' ? 'page' : undefined} onClick={showMetrics}>数据总览</button>
      <button type="button" aria-current={page === 'data' && section === 'review' ? 'page' : undefined} onClick={() => { setSection('review'); onNavigate('data'); }}>内容复盘</button>
      <button type="button" aria-current={page === 'weekly' ? 'page' : undefined} onClick={() => { setSection('metrics'); onNavigate('weekly'); }}>AI 周报</button>
    </nav>
    {page === 'weekly' ? <WeeklyReport onNavigate={onNavigate} /> : section === 'review' ? <div className="px-7 py-6">
      {recordIds && <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">正在查看所选作品的复盘</p>
        <div className="flex flex-wrap gap-2">
          {recordIds.length === 1 && <Button disabled={reviewing} onClick={() => void reviewWork()}>{reviewing ? '正在复盘…' : '复盘这条作品'}</Button>}
          {taskRequest && onOpenTask && <Button variant="outline" onClick={() => onOpenTask(taskRequest.taskId)}>返回这篇作品</Button>}
          <Button variant="ghost" onClick={() => setRecordIds(undefined)}>查看全部复盘</Button>
        </div>
      </div>}
      {reviewError && <p role="alert" className="mb-4 text-sm text-destructive">{reviewError}</p>}
      {profileId ? <GrowthLearningPanel key={`${profileId}-${reviewVersion}`} profileId={profileId} active onOpenTask={id => onOpenTask?.(id)} onOpenData={showMetrics} recordIds={recordIds} /> : <p role="status">请先选择工作空间，再查看内容复盘。</p>}
    </div> : <DataCenter taskRequest={taskRequest} onOpenTask={onOpenTask} onOpenSettings={() => onNavigate('settings')} />}
  </div>;
}
