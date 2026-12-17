import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  STRATEGY_CONFIRMED_CONTINUATION,
  type ChatSelection,
  type GuideAction,
  type GuidePage,
  type Strategy,
} from '@gravity/core';
import type { ChatContextValue } from '@/components/chat/ChatProvider';
import { planningConversationExcerpt } from '@/components/plan/planningConversation';
import type { Page } from '@/components/layout/nav-data';
import StrategyReviewDialog from './StrategyReviewDialog';
import { rememberTaskNavigation } from './taskNavigation';

/**
 * 引导动作的唯一执行入口(docs/50 §3.1 / Phase 1)。
 *
 * 以前同一个「下一步」由 App 的 continueGuidance、WorkbenchConversation 的 guideAction、
 * WorkspaceJourney 的 run、StatePanel 的回调各自实现:同一个 plan / review-strategy 动作,
 * 从不同入口点会有不同落点,有的直接打开弹层,有的只是切回对话。
 *
 * 现在所有 surface 都调用这里的 run():
 * - chat              → 发送预设消息(对话页可带页面上下文与任务选中)
 * - review-strategy   → 打开方向核对弹层,不换页
 * - confirm-strategy  → 同样打开核对弹层,确认在弹层里完成
 * - plan              → 直接触发计划定制,不换页
 * - navigate          → 保留任务 / 方案 / 阶段上下文后跳转
 *
 * 调用方负责展示错误;这里只做业务判断并抛出可读的原因。
 */
export interface GuideActionOptions {
  /** chat 动作的页面上下文;对话页在讨论方向时传 strategy */
  chatPage?: GuidePage;
  /** chat 动作随消息上报的选中对象 */
  selection?: ChatSelection;
}

interface GuideActionDeps {
  profileId: string | null;
  strategy: Strategy | null;
  chat: ChatContextValue;
  planRunning: boolean;
  setPage: (page: Page) => void;
  setCommandTask: (value: { taskId: string; nonce: number; profileId?: string } | null) => void;
  onCloseAssistant: () => void;
  onDiscussDirection: (profileId: string) => void;
  onClearDirectionDiscussion: () => void;
}

export interface GuideActions {
  run: (action: GuideAction, options?: GuideActionOptions) => Promise<void>;
  reviewOpen: boolean;
  dialog: ReactNode;
}

const HANDOFF_EVENT = 'gravity:before-content-handoff';
const WORKSHOP_EVENT = 'gravity:workshop-memory-changed';

function rememberWorkshopValue(key: string, value: string) {
  const name = `gravity:workshop:${key}`;
  localStorage.setItem(name, value);
  window.dispatchEvent(new CustomEvent(WORKSHOP_EVENT, { detail: name }));
}

export function useGuideActions(deps: GuideActionDeps): GuideActions {
  const [reviewOpen, setReviewOpen] = useState(false);
  const current = useRef(deps);
  current.current = deps;

  // 切换工作空间或方向消失时，弹层不能继续挂在旧数据上
  useEffect(() => { setReviewOpen(false); }, [deps.profileId]);
  useEffect(() => { if (!deps.strategy) setReviewOpen(false); }, [deps.strategy]);

  // 行动卡 / 其他页面要求核对方向时，统一交给这里；没有方向时不拦截，保持原有回退
  useEffect(() => {
    const openReview = (event: Event) => {
      if (!current.current.strategy) return;
      event.preventDefault();
      setReviewOpen(true);
    };
    window.addEventListener('gravity:review-strategy', openReview);
    return () => window.removeEventListener('gravity:review-strategy', openReview);
  }, []);

  const run = useCallback(async (action: GuideAction, options?: GuideActionOptions): Promise<void> => {
    const { profileId, strategy, chat, planRunning, setPage } = current.current;
    if (action.kind === 'chat') {
      if (chat.busy) throw new Error('请等当前对话结束后继续');
      const page = options?.chatPage ?? 'chat';
      chat.send(action.message, [], {
        page,
        ...(options?.selection ? { selection: options.selection } : {}),
      });
      if (page === 'strategy') current.current.onClearDirectionDiscussion();
      setPage('chat');
      return;
    }
    if (action.kind === 'review-strategy' || action.kind === 'confirm-strategy') {
      if (!strategy) throw new Error('方向还没有生成，请先在对话里聊清方向');
      setReviewOpen(true);
      return;
    }
    if (action.kind === 'plan') {
      if (!profileId) throw new Error('请先选择工作空间');
      if (!strategy?.confirmedAt) throw new Error('请先确认推广方向，再安排计划');
      if (chat.busy) throw new Error('请等当前对话结束后再创建计划');
      if (planRunning) return;
      await window.gravity.workbench.recomputePlan({
        profileId,
        instructions: planningConversationExcerpt(chat.items),
      });
      return;
    }
    // navigate：离开当前任务前先确认没有未保存编辑；只在这里检查一次
    if (!window.dispatchEvent(new Event(HANDOFF_EVENT, { cancelable: true }))) {
      throw new Error('请先保存或取消当前编辑，再继续下一步。');
    }
    if (action.creativeKind && action.taskId) {
      rememberWorkshopValue('mode', action.creativeKind);
      rememberWorkshopValue(`task:${action.creativeKind}`, action.taskId);
      current.current.setCommandTask(null);
      current.current.onCloseAssistant();
      setPage('workshop');
      return;
    }
    if (action.taskId) {
      if (profileId) rememberWorkshopValue(`guide-task:${profileId}`, action.taskId);
      rememberTaskNavigation(action.taskId, action.taskStage ?? 'copy', action.variantId);
      current.current.setCommandTask({ taskId: action.taskId, nonce: Date.now(), profileId: profileId ?? undefined });
    }
    current.current.onCloseAssistant();
    setPage(action.page);
  }, []);

  const close = () => setReviewOpen(false);
  const dialog = (
    <StrategyReviewDialog
      open={reviewOpen}
      strategy={deps.strategy}
      disabled={deps.chat.busy}
      onClose={close}
      onConfirmed={() => {
        close();
        deps.chat.send(STRATEGY_CONFIRMED_CONTINUATION, [], { page: 'chat' });
        deps.setPage('chat');
      }}
      onDiscuss={() => {
        close();
        if (deps.profileId) deps.onDiscussDirection(deps.profileId);
        deps.setPage('chat');
      }}
      onSend={message => {
        close();
        deps.chat.send(message, [], { page: 'chat' });
        deps.setPage('chat');
      }}
    />
  );

  return { run, reviewOpen, dialog };
}
