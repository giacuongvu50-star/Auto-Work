import path from 'node:path';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const WORKFLOW_VERSION = 'gravity-comfy-1';
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function comfyUrl() {
  const value = process.env.GRAVITY_COMFY_URL;
  if (!value) throw new Error('COMFY_NOT_CONFIGURED');
  const url = new URL(value);
  // First deployment is deliberately loopback-only. Remote execution needs an authenticated private gateway.
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('COMFY_INVALID_ADDRESS');
  return url.origin;
}
export function storageRoot() {
  const root = process.env.GRAVITY_PRODUCTION_STORAGE;
  if (!root || !path.isAbsolute(root)) throw new Error('PRODUCTION_STORAGE_NOT_CONFIGURED');
  return root;
}
function key() {
  const value = process.env.GRAVITY_AI_CONFIG_KEY;
  if (!value || !/^[0-9a-f]{64}$/i.test(value)) throw new Error('PRODUCTION_ENCRYPTION_NOT_CONFIGURED');
  return Buffer.from(value, 'hex');
}
export function seal(id: string, value: unknown): string {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(`gravity-production:${id}`));
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map(b => b.toString('base64')).join('.');
}
export function unseal<T>(id: string, value: string): T {
  const [iv, tag, body] = value.split('.').map(v => Buffer.from(v, 'base64'));
  const cipher = createDecipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(`gravity-production:${id}`)); cipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([cipher.update(body), cipher.final()]).toString());
}
export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function jobToken(id: string) {
  const secret = process.env.GRAVITY_COMFY_BROKER_SECRET;
  if (!secret || secret.length < 32) throw new Error('COMFY_BROKER_NOT_CONFIGURED');
  return createHmac('sha256', secret).update(`gravity-comfy:${id}`).digest('hex');
}
export function authorizedNode(req: Request, id: string): boolean {
  if (!UUID.test(id)) return false;
  try {
    const actual = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
    const expected = jobToken(id);
    return actual.length === expected.length && timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
  } catch { return false; }
}
