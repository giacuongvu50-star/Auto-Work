import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ token: 'login-token' }));
vi.mock('../apiClient', () => ({ apiBaseUrl: () => 'http://127.0.0.1:3000', getApiToken: () => api.token }));
import { VisualBridge } from './visualBridge';
let bridge: VisualBridge, send: ReturnType<typeof vi.fn<(message: unknown) => void>>, upstream: ReturnType<typeof vi.fn>;
const request = { goal: '读取', mode: 'read', frame: 'f1', fields: {}, history: [], image: { width: 1000, height: 800 } };
beforeEach(() => { api.token = 'login-token'; send = vi.fn(); bridge = new VisualBridge(); bridge.connect(send); upstream = vi.fn(async () => Response.json({ result: { frame: 'f1', action: { kind: 'done', data: { followers: '12' } } } })); vi.stubGlobal('fetch', upstream); });
afterEach(() => { bridge.disconnect(); vi.unstubAllGlobals(); });
function upload() { bridge.receive({ type: 'VISUAL_CHUNK', id: 'v1', offset: 0, data: 'data:image/jpeg;base64,AAAA' }); }
it('assembles ordered screenshot chunks and returns model result without credentials', async () => {
  upload(); bridge.receive({ type: 'VISUAL_DECIDE', id: 'v1', request });
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'VISUAL_REPLY', result: expect.objectContaining({ frame: 'f1' }) })));
  expect(upstream.mock.calls[0][0]).toBe('http://127.0.0.1:3000/api/v1/proxy/browser-vision');
  expect(JSON.stringify(send.mock.calls)).not.toContain('login-token');
});
it.each([{ offset: 3, data: 'AAAA' }, { offset: 0, data: 'A'.repeat(60001) }])('rejects out of order or oversized chunk', chunk => {
  bridge.receive({ type: 'VISUAL_CHUNK', id: 'v1', ...chunk });
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ error: expect.any(String) }));
  expect(upstream).not.toHaveBeenCalled();
});
it('does not deliver a decision after disconnect', async () => {
  let finish!: (r: Response) => void;
  upstream.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  upload(); bridge.receive({ type: 'VISUAL_DECIDE', id: 'v1', request }); bridge.disconnect();
  finish(Response.json({ result: { frame: 'f1', action: { kind: 'done', data: {} } } }));
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(send.mock.calls.some(c => (c[0] as { result?: unknown }).result)).toBe(false);
});
it('does not deliver data into a switched login session', async () => {
  let finish!: (r: Response) => void;
  upstream.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  upload(); bridge.receive({ type: 'VISUAL_DECIDE', id: 'v1', request }); api.token = 'different';
  finish(Response.json({ result: { frame: 'f1', action: { kind: 'done', data: {} } } }));
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(send.mock.calls.some(c => (c[0] as { result?: unknown }).result)).toBe(false);
});
