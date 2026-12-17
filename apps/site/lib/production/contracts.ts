import {WAN_CREATE_PATH} from '../../../../packages/core/src/providers/wan';
import { mediaInput } from '@/lib/ai/mediaInput';
import { UUID } from './config';
export type ProductionKind = 'diagnostic' | 'image' | 'trial' | 'final';
export interface MediaSpec { path: string; body: Record<string, unknown> }
export function videoParameters(spec:MediaSpec):Record<string,unknown>{return spec.path===WAN_CREATE_PATH?spec.body.parameters as Record<string,unknown>:spec.body;}
export interface ProductionPayload {
  // The creative packet stays private and is bound to this exact script/version.
  creativePacket: Record<string, unknown>;
  shots: MediaSpec[];
}
export interface Artifact { filename: string; sha256: string; bytes: number; mime: string; duration?: number; audio?: boolean }
export interface ProductionResult { artifact: Artifact; taskIds: string[] }
export interface ProductionJob {
  id: string; user_id: string | null; profile_id: string | null; task_id: string | null;
  kind: ProductionKind; status: string; request_key: string; payload_encrypted: string; payload_hash: string;
  parent_id: string | null; round_id: string; approved_at: Date | null; delivered_at: Date | null;
  prompt_id: string; workflow_version: string; result: ProductionResult | null; error_code: string | null;
  lease_owner: string | null; created_at: Date; updated_at: Date;
  review_status: 'not_required'|'pending'|'running'|'close'|'different'|'uncertain'|'unavailable';
  review_encrypted: string|null;
}
export function parsePayload(kind: 'image' | 'trial', input: unknown): ProductionPayload {
  const v = input as ProductionPayload;
  if (!v || !v.creativePacket || typeof v.creativePacket !== 'object' || Array.isArray(v.creativePacket) || !Array.isArray(v.shots) || v.shots.length < 1 || v.shots.length > (kind === 'image' ? 1 : 12)) throw new Error('INVALID_CREATIVE_PACKET');
  // Require the caller's approved script and intent, rather than inventing them from task title.
  if (typeof v.creativePacket.intent !== 'string' || !v.creativePacket.intent.trim() || typeof v.creativePacket.scriptVersion !== 'string' || !v.creativePacket.scriptVersion.trim()) throw new Error('MISSING_CREATIVE_INTENT');
  const shots = v.shots.map(spec => {
    const checked = mediaInput(spec.path, spec.body);
    if (checked.kind !== (kind === 'image' ? 'image' : 'video')) throw new Error('INVALID_MEDIA_KIND');
    return { path: spec.path, body: checked.body };
  });
  // Assembly preserves the approved shape; don't silently stretch mixed ratios or resolutions.
  if (kind === 'trial' && shots.some(s => s.path !== shots[0].path || videoParameters(s).resolution !== videoParameters(shots[0]).resolution || videoParameters(s).ratio !== videoParameters(shots[0]).ratio)) throw new Error('INCONSISTENT_SHOT_FORMAT');
  if (kind === 'trial' && v.creativePacket.requiresAudio === true && shots.some(s => s.path !== '/v2/video_generation' && (s.path !== WAN_CREATE_PATH || videoParameters(s).audio!==true))) throw new Error('AUDIO_WORKFLOW_REQUIRED');
  return { creativePacket: v.creativePacket, shots };
}
export function safeJob(job: ProductionJob) {
  return { id: job.id, kind: job.kind, status: job.status, version: job.payload_hash, workflowVersion: job.workflow_version,
    createdAt: new Date(job.created_at).getTime(), updatedAt: new Date(job.updated_at).getTime(),
    errorCode: job.error_code, approved: !!job.approved_at, delivered: !!job.delivered_at,
    reviewStatus: job.review_status??'not_required',
    artifact: job.status === 'succeeded' ? job.result?.artifact ?? null : null };
}
export function validId(value: unknown): value is string { return typeof value === 'string' && UUID.test(value); }
