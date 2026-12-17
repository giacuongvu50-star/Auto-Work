import { marketingContext } from '../../workspace/profile/marketing-profile';
import type { Profile } from '../../types';

/** Saved workspace facts are user-provided context, not proof of a filmed product workflow. */
export interface CreativeWorkspace {
  kind: 'product' | 'personal';
  name: string;
  problem?: string;
  audience?: string;
  scenarios?: string;
  differentiation?: string;
  background?: string;
  notes?: string;
  marketing?: string;
}
export function creativeWorkspace(profile?: Profile | null): CreativeWorkspace | undefined {
  if (!profile) return undefined;
  const clip = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  return {
    ...(profile.marketing ? {marketing:marketingContext(profile)} : {}),
    kind: profile.kind, name: clip(profile.name, 160), notes: clip(profile.notes, 4000),
    ...(profile.kind === 'product'
      ? { problem: clip(profile.problem, 1000), audience: clip(profile.targetUsers, 600), scenarios: clip(profile.scenarios, 1000), differentiation: clip(profile.differentiation, 1000) }
      : { background: clip(profile.background, 800) }),
  };
}
export { PRODUCT_CREATIVE_RULES } from '../../prompts/productCreative';
