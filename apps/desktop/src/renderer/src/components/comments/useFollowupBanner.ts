/**
 * 评审 §3 段 PR-D 抽(caveat 3):把 App.tsx 里 inline 的 followup 订阅 + LLM consent 状态机
 * 抽成独立 hook,让 AppShell 只剩渲染与路由职责。
 *
 * 行为:
 * - 启动时拉取 commentFollowup settings(取 llmConsent + dismissedRecords)
 * - 订阅 main 进程推送的 comments.onFollowup → 维护 pending state
 * - 推送时按 dismissedRecords 过滤(PR-F 后续:关过的 record 不再提醒)
 * - 用户点 banner 关闭 → 持久化当前 pending 的 recordId 到 settings
 * - 用户点「允许 AI 起草」→ 写 settings + 更新本地
 *
 * 设计取舍:
 * - 关闭是「持久化 + 清当前 pending」:避免下次推送又冒同一批
 * - dismissed 集合不主动清理:用户主动关的 record 默认永久 dismiss
 *   (除非用户在设置里手动清空)。超出上限由主进程解析时裁剪到末尾 N 条
 */
import { useCallback, useEffect, useRef, useState } from "react";

export interface FollowupTopRecord {
  recordId: string;
  count: number;
}

export interface FollowupItem {
  recordId: string;
  count: number;
}

export interface FollowupPending {
  total: number;
  topRecord: FollowupTopRecord | null;
  /** 过滤 dismissed 后的全量 items —— dismiss() 时全部入 set */
  items: FollowupItem[];
}

export interface UseFollowupBannerApi {
  pending: FollowupPending | null;
  /** 用户当前 LLM consent 状态(默认 true,fetch 完后纠正) */
  llmConsent: boolean;
  consentBusy: boolean;
  /** 关闭 banner:当前 pending 的所有 recordId 写入 settings.dismissedRecords */
  dismiss: () => Promise<void>;
  /** 用户点「允许 AI 起草」 → 写 settings + 更新本地状态 */
  enableConsent: () => Promise<void>;
}

export function useFollowupBanner(): UseFollowupBannerApi {
  const [pending, setPending] = useState<FollowupPending | null>(null);
  const [llmConsent, setLlmConsent] = useState<boolean>(true);
  const [consentBusy, setConsentBusy] = useState<boolean>(false);
  // 用 ref 而不是 state:不在渲染期依赖,只作为 set 检查的快路径
  const dismissedRef = useRef<Set<string>>(new Set());

  // PR-E:拉取 comment-followup settings(llmConsent + dismissedRecords)
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const s = (await window.gravity.commentFollowup.get()) as {
          enabled: boolean;
          intervalMin: number;
          staleDays: number;
          llmConsent: boolean;
          dismissedRecords: string[];
        };
        if (cancelled) return;
        setLlmConsent(Boolean(s.llmConsent));
        dismissedRef.current = new Set(s.dismissedRecords);
        // 启动时如果 pending 已有值,按刚加载的 dismissed 集重新过滤
        setPending((prev) => filterPending(prev, dismissedRef.current));
      } catch {
        // 拿不到就保持默认 true,不影响 banner 主显示
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // PR-E:订阅 comment-followup 推送,顶部 banner 提醒
  useEffect(() => {
    const off = window.gravity.comments.onFollowup((payload) => {
      if (payload.totalPending === 0) {
        setPending(null);
        return;
      }
      // 过滤 dismissed 的 record
      const visible = payload.items.filter((it) => !dismissedRef.current.has(it.recordId));
      if (visible.length === 0) {
        setPending(null);
        return;
      }
      const top = visible[0];
      setPending({
        // banner 显示的 total 用 visible 之和(过滤后的真实数),不撒谎
        total: visible.reduce((sum, it) => sum + it.count, 0),
        topRecord: top ? { recordId: top.recordId, count: top.count } : null,
        items: visible.map((it) => ({ recordId: it.recordId, count: it.count })),
      });
    });
    return off;
  }, []);

  const dismiss = useCallback(async () => {
    if (!pending || pending.items.length === 0) {
      setPending(null);
      return;
    }
    const next = new Set(dismissedRef.current);
    for (const it of pending.items) next.add(it.recordId);
    dismissedRef.current = next;
    setPending(null);
    try {
      await window.gravity.commentFollowup.set({
        dismissedRecords: JSON.stringify(Array.from(next)),
      });
    } catch (err) {
      console.warn("[gravity] persist dismissed records failed:", err);
    }
  }, [pending]);

  const enableConsent = useCallback(async () => {
    if (consentBusy) return;
    setConsentBusy(true);
    try {
      await window.gravity.commentFollowup.set({ llmConsent: "1" });
      setLlmConsent(true);
    } catch (err) {
      console.warn("[gravity] enable llmConsent failed:", err);
    } finally {
      setConsentBusy(false);
    }
  }, [consentBusy]);

  return { pending, llmConsent, consentBusy, dismiss, enableConsent };
}

/**
 * 给定 pending 与 dismissed set,返过滤后的 pending;如果全部被过滤,返 null。
 * 启动时 fetch 完 settings 后用此函数把已有 pending(理论上不会出现,但防御性)
 * 重新过滤,避免出现「先有 pending → 拿到 dismissed → 还显示已 dismiss 的」。
 */
function filterPending(
  prev: FollowupPending | null,
  dismissed: Set<string>,
): FollowupPending | null {
  if (!prev) return prev;
  const visible = prev.items.filter((it) => !dismissed.has(it.recordId));
  if (visible.length === 0) return null;
  const top = visible[0];
  return {
    total: visible.reduce((sum, it) => sum + it.count, 0),
    topRecord: top ? { recordId: top.recordId, count: top.count } : null,
    items: visible,
  };
}
