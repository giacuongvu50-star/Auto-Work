import { comfyUrl, UUID } from '../config';

export async function comfyRequest(route: string, init: RequestInit = {}, timeoutMs = 15_000) {
  const response = await fetch(comfyUrl() + route, { ...init, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(response.status === 400 ? 'COMFY_GRAPH_REJECTED' : 'COMFY_UNAVAILABLE');
  return response;
}
export async function connectionStatus() {
  try {
    const [stats, diagnostic, generate, deliver] = await Promise.all(['/system_stats','/object_info/GravityDiagnostic','/object_info/GravityGenerate','/object_info/GravityDeliver'].map(route=>comfyRequest(route).then(r=>r.json())));
    return { connected: true, nodesReady: !!(diagnostic.GravityDiagnostic && generate.GravityGenerate && deliver.GravityDeliver), version: typeof stats.system?.comfyui_version === 'string' ? stats.system.comfyui_version.slice(0, 40) : null };
  } catch { return { connected: false, nodesReady: false, version: null }; }
}
export function workflow(id: string, kind: string) {
  if (!UUID.test(id)) throw new Error('INVALID_JOB');
  return kind === 'diagnostic'
    ? { '1': { class_type: 'GravityDiagnostic', inputs: { job_id: id } } }
    : { '1': { class_type: 'GravityGenerate', inputs: { job_id: id } }, '2': { class_type: 'GravityDeliver', inputs: { job_id: id, media: ['1', 0] } } };
}
/** ComfyUI does not deduplicate prompt_id. Only the durable worker may call this once. */
export async function submit(id: string, promptId: string, kind: string) {
  const result = await comfyRequest('/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt_id: promptId, prompt: workflow(id, kind), client_id: 'gravity-worker' }) }).then(r => r.json());
  if (result.prompt_id !== promptId) throw new Error('COMFY_SUBMISSION_UNKNOWN');
}
export async function inspect(promptId: string) {
  const history = await comfyRequest(`/history/${promptId}`).then(r => r.json());
  if (history[promptId]) return { state: 'history' as const, entry: history[promptId] };
  const queue = await comfyRequest('/queue').then(r => r.json());
  const present = [...(queue.queue_running ?? []), ...(queue.queue_pending ?? [])].some(row => Array.isArray(row) && row[1] === promptId);
  return { state: present ? 'running' as const : 'missing' as const };
}
