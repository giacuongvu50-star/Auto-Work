import type { Diagnosis, Plan, Profile, Strategy } from "../types";

/**
 * §3 段(评审 #XXX):档案 / 诊断 / 策略 / 计划 的过期标记。
 *
 * strategy / plan 是「生成时点」的快照;改上游(profile / diagnosis)后,下游
 * 不自动重算。本函数纯计算标记,UI 据此在 GrowthStrategy / Calendar /
 * PlanBoard 顶部显示「数据已过期」banner + 「重算」按钮。
 *
 * 规则(单向,只标 stale 不标 fresh):
 *   - strategy stale 当 profile.updatedAt > strategy.createdAt
 *                或 (diagnosis?.createdAt ?? 0) > strategy.createdAt
 *   - plan stale 当 strategy.createdAt > plan.createdAt
 *             或 strategy 自身 stale(plan 引用了过期的 strategy)
 *             或 profile.updatedAt > plan.createdAt
 *             或 (diagnosis?.createdAt ?? 0) > plan.createdAt
 *
 * 入参全部可选;缺 strategy / plan / diagnosis 时相应标记 not-applicable(不算 stale)。
 *
 * 纯函数 + 类型只读,不依赖 DB / LLM / React。
 */

export interface StaleFlags {
  strategy: { stale: boolean; reasons: string[] };
  plan: { stale: boolean; reasons: string[] };
}

export interface StalenessInput {
  profile?: Pick<Profile, "updatedAt"> | null;
  diagnosis?: Pick<Diagnosis, "createdAt"> | null;
  strategy?: Pick<Strategy, "createdAt"> | null;
  plan?: Pick<Plan, "createdAt"> | null;
}

export function computeStaleness(input: StalenessInput): StaleFlags {
  const profileAt = input.profile?.updatedAt ?? 0;
  const diagnosisAt = input.diagnosis?.createdAt ?? 0;
  const strategyAt = input.strategy?.createdAt ?? 0;
  const planAt = input.plan?.createdAt ?? 0;

  const strategyReasons: string[] = [];
  if (input.strategy) {
    if (profileAt > strategyAt) strategyReasons.push("档案自策略生成后被更新");
    if (diagnosisAt > strategyAt) strategyReasons.push("诊断自策略生成后更新");
  }

  const planReasons: string[] = [];
  if (input.plan) {
    if (profileAt > planAt) planReasons.push("档案自计划生成后被更新");
    if (diagnosisAt > planAt) planReasons.push("诊断自计划生成后更新");
    if (input.strategy && strategyAt > planAt) {
      planReasons.push("策略自计划生成后重新生成");
    }
  }

  return {
    strategy: { stale: strategyReasons.length > 0, reasons: strategyReasons },
    plan: {
      // plan 依赖 strategy 内容 → strategy 过期时 plan 必然也过期
      stale: planReasons.length > 0 || strategyReasons.length > 0,
      // plan 自身 reasons 之外,若因 strategy 过期连带,把 strategy 的 reasons
      // 一并透出 —— 否则用户看到「当前计划可能已过期」却无任何 reason 提示,
      // 不知该重算什么(评审 #239 阻断 2)。
      reasons:
        planReasons.length > 0
          ? planReasons
          : strategyReasons.length > 0
            ? [...strategyReasons.map((r) => `策略变更连带影响:${r}`)]
            : [],
    },
  };
}
