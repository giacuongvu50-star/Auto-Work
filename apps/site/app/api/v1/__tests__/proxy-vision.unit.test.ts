import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  rate: vi.fn(),
  config: vi.fn(),
}));

vi.mock('@/lib/api/requireAuth', () => ({ requireAuth: mocks.auth }));
vi.mock('@/lib/api/sharedRateLimit', () => ({ sharedRateLimitGate: mocks.rate }));
vi.mock('@/lib/ai/serviceConfig', () => ({ resolveAIService: mocks.config }));

import { GET, POST } from '../proxy/vision/route';

const input = {
  target: 'image-upload-entry',
  image: {
    dataUrl: 'data:image/png;base64,AAAA',
    width: 1280,
    height: 960,
  },
  viewport: { width: 1280, height: 960, devicePixelRatio: 1 },
};

const request = (patch: Record<string, unknown> = {}) => new Request(
  'https://gravity.test/api/v1/proxy/vision',
  {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, ...patch }),
  },
);

let upstream: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: 'user-1' } });
  mocks.rate.mockResolvedValue(null);
  mocks.config.mockResolvedValue({
    key: 'server-secret',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  });
  upstream = vi.fn().mockResolvedValue(Response.json({
    choices: [{ message: { content: '{"found":true,"x":0.4,"y":0.5,"label":"上传图文","confidence":0.9}' } }],
  }));
  vi.stubGlobal('fetch', upstream);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('视觉定位代理（PoC）', () => {
  it('使用服务端 Qwen Key，返回解析后的坐标，不把 Key 下发给客户端', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result).toEqual({ found: true, x: 0.4, y: 0.5, label: '上传图文', confidence: 0.9 });
    expect(JSON.stringify(body)).not.toContain('server-secret');

    const [url, init] = upstream.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer server-secret');
    const upstreamBody = JSON.parse(String(init.body)) as {
      model: string;
      temperature: number;
      messages: { role: string; content: unknown }[];
    };
    expect(upstreamBody.model).toBe('qwen3-vl-plus');
    expect(upstreamBody.temperature).toBe(0);
    const user = upstreamBody.messages.find(message => message.role === 'user');
    const parts = user?.content as { type: string; image_url?: { url: string } }[];
    expect(parts[1]?.image_url?.url).toBe(input.image.dataUrl);
  });

  it('GET 只返回可用性，不返回 Key', async () => {
    const body = await (await GET(request())).json();
    expect(body).toEqual({ available: true, mode: 'poc', model: 'qwen3-vl-plus' });
    expect(JSON.stringify(body)).not.toContain('server-secret');
  });

  it('未登录、限流、参数无效时都不调用上游', async () => {
    mocks.auth.mockResolvedValueOnce({ response: Response.json({ error: '未登录' }, { status: 401 }) });
    expect((await POST(request())).status).toBe(401);

    mocks.rate.mockResolvedValueOnce(Response.json({ error: '限流' }, { status: 429 }));
    expect((await POST(request())).status).toBe(429);

    expect((await POST(request({ target: 'unknown' }))).status).toBe(400);
    expect((await POST(request({ image: { ...input.image, dataUrl: 'https://evil.test/x.png' } }))).status).toBe(400);
    expect((await POST(request({ viewport: { width: 0, height: 10, devicePixelRatio: 1 } }))).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('平台未配置 Qwen 时返回可读的 503', async () => {
    mocks.config.mockResolvedValueOnce(null);
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('Key');
  });

  it('上游失败不泄露密钥或上游正文', async () => {
    upstream.mockResolvedValueOnce(new Response('server-secret', { status: 403 }));
    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('server-secret');
  });

  it('生产环境默认关闭，显式开关才启用', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect((await POST(request())).status).toBe(404);
    vi.stubEnv('GRAVITY_VISION_POC', '1');
    expect((await POST(request())).status).toBe(200);
  });
});
