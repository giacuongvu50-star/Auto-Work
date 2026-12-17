import { useEffect, useRef, useState } from 'react';
import type { WbState } from './StatePanel';

/** 确认后的续聊只属于点击时的工作空间和会话。 */
export function useStrategyConfirmation(options: {
  profileId?: string;
  sessionId?: string | null;
  busy: boolean;
  active?: boolean;
  apply: (state: WbState) => void;
  onConfirmed: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const current = useRef(options);
  current.current = options;
  const key = JSON.stringify([options.profileId, options.sessionId, options.active !== false]);
  const scope = useRef({ key, revision: 0 });
  if (scope.current.key !== key) scope.current = { key, revision: scope.current.revision + 1 };
  const mounted = useRef(false), inFlight = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; scope.current.revision++; };
  }, []);
  useEffect(() => { setError(''); }, [key]);

  async function confirm(strategyId?: string) {
    if (inFlight.current || current.current.busy || current.current.active === false) return;
    if (!strategyId || !options.profileId) { setError('请重新查看策略后确认'); return; }
    const revision = scope.current.revision;
    const isCurrent = () => mounted.current && revision === scope.current.revision;
    inFlight.current = true;
    setPending(true);
    setError('');
    try {
      const state = await window.gravity.workbench.confirmStrategy(strategyId) as WbState;
      if (!isCurrent()) return;
      if (state.profile?.id !== options.profileId || state.strategy?.id !== strategyId || !state.strategy.confirmedAt) {
        throw new Error('策略状态已变化，请重新查看后确认');
      }
      current.current.apply(state);
      if (current.current.busy) {
        setError('推广方向已确认，请等当前对话结束后继续整理行动卡');
        return;
      }
      current.current.onConfirmed();
    } catch (err) {
      if (isCurrent()) setError(err instanceof Error ? err.message : String(err));
    } finally {
      inFlight.current = false;
      if (mounted.current) setPending(false);
    }
  }
  return { confirm, pending, error };
}
