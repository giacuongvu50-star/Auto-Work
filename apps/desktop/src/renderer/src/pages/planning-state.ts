import { hasRealProfile } from '@gravity/core';
import type { WbState } from '@/components/workbench/StatePanel';
export type PlanningStep = 'profile' | 'analysis' | 'direction' | 'plan';
export function currentPlanningStep(state: WbState): PlanningStep {
  if (!hasRealProfile(state.profile)) return 'profile';
  if (state.strategy) return state.strategy.confirmedAt ? 'plan' : 'direction';
  if (state.profile.kind === 'personal') return 'analysis';
  return state.diagnosis ? 'direction' : 'analysis';
}
