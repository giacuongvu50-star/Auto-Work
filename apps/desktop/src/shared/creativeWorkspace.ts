import type { VideoCreationPlan } from '@gravity/core';
export interface CreativeRevision { id: string; title: string; body: string; createdAt: number; videoPlan?: VideoCreationPlan }
export interface CreativeAudio { music: boolean; narration: boolean; ambient: boolean }
export interface CreativeMedia {
  id: string; kind: 'image'|'video'; prompt: string; ratio: '16:9'|'9:16'; duration: number;
  revisionId: string; state: 'proposed'|'running'|'succeeded'|'uncertain'|'failed';
  assetId?: string; error?: string; audio?: CreativeAudio;
}
export interface CreativeWork {
  createdAt?: number;
  id: string; title: string; revision: number; updatedAt: number;
  messages: { role: 'user'|'assistant'; content: string }[];
  productResearch?: { url: string; text: string; sources: string[]; readAt: string };
  videoReview?: { input?: unknown; candidate?: VideoCreationPlan; body?: string; issues: string[] };
  versions: CreativeRevision[]; media: CreativeMedia[];
}
