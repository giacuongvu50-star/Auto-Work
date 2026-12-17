import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ auth: vi.fn(), rate: vi.fn(), config: vi.fn() }));
vi.mock('@/lib/api/requireAuth', () => ({ requireAuth: mocks.auth }));
vi.mock('@/lib/api/sharedRateLimit', () => ({ sharedRateLimitGate: mocks.rate }));
vi.mock('@/lib/ai/serviceConfig', () => ({ resolveAIService: mocks.config }));
import { POST } from '../proxy/browser-vision/route';
const input = { goal: '读取粉丝', mode: 'read', frame: 'f1', fields: {}, history: [], image: { dataUrl: 'data:image/jpeg;base64,AAAA', width: 1000, height: 800 } };
const req = (patch = {}) => new Request('https://gravity.test/api/v1/proxy/browser-vision', { method: 'POST', body: JSON.stringify({ ...input, ...patch }) });
let upstream: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.clearAllMocks(); mocks.auth.mockResolvedValue({ user: { id: 'u1' } }); mocks.rate.mockResolvedValue(null);
  mocks.config.mockResolvedValue({ key: 'server-secret', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' });
  upstream = vi.fn(async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ frame: 'f1', action: { kind: 'done', data: { followers: '123' } } }) } }] }));
  vi.stubGlobal('fetch', upstream);
});
afterEach(() => vi.unstubAllGlobals());
it('authenticates, sends one image, and returns only validated decision', async () => {
  const response = await POST(req()); expect(response.status).toBe(200);
  const body = await response.json(); expect(body.result.action.data.followers).toBe('123');
  expect(JSON.stringify(body)).not.toContain('server-secret');
  const payload = JSON.parse(upstream.mock.calls[0][1].body);
  expect(payload.messages[1].content[1].image_url.url).toBe(input.image.dataUrl);
});
it('rejects external image URL before contacting model', async () => {
  expect((await POST(req({ image: { ...input.image, dataUrl: 'https://evil.test' } }))).status).toBe(400);
  expect(upstream).not.toHaveBeenCalled();
});
it('requires login', async () => { mocks.auth.mockResolvedValue({ response: Response.json({}, { status: 401 }) }); expect((await POST(req())).status).toBe(401); expect(upstream).not.toHaveBeenCalled(); });
it('honors rate limit', async () => { mocks.rate.mockResolvedValue(Response.json({}, { status: 429 })); expect((await POST(req())).status).toBe(429); expect(upstream).not.toHaveBeenCalled(); });
it.each(['length', 'content_filter'])('rejects truncated or filtered result (%s)', finish_reason => {
  upstream.mockResolvedValue(Response.json({ choices: [{ finish_reason, message: { content: '{}' } }] }));
  return expect(POST(req()).then(r => r.status)).resolves.toBe(422);
});
it('rejects model attempt to click in read mode', async () => {
  upstream.mockResolvedValue(Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ frame: 'f1', action: { kind: 'click', x: .5, y: .5, label: '关注' } }) } }] }));
  expect((await POST(req())).status).toBe(422);
});

it('distinguishes provider outage from invalid model output without exposing provider text', async () => {
  upstream.mockResolvedValue(new Response('provider-secret', { status: 503 }));
  const response = await POST(req());
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ code: 'VISION_UPSTREAM', error: '视觉服务暂不可用' });
});
it('distinguishes malformed JSON from an unsafe action', async () => {
  upstream.mockResolvedValue(Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'private-invalid-output' } }] }));
  const response = await POST(req());
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ code: 'VISION_JSON', error: '视觉模型返回的动作格式无效' });
});
