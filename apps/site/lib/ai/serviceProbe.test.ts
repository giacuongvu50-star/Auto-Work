import { describe, expect, it, vi } from 'vitest';
import { probeAIService } from './serviceProbe';

describe('probeAIService', () => {
  it('probes DeepSeek /models with zero cost', async () => {
    const fetcher = vi.fn(async (url: RequestInfo | URL) => {
      expect(String(url)).toBe('https://api.deepseek.com/models');
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    });
    const res = await probeAIService(
      { id: 'deepseek', key: 'sk-test', baseUrl: 'https://api.deepseek.com' },
      fetcher,
    );
    expect(res.ok).toBe(true);
    expect(res.message).toContain('未产生费用');
  });

  it('probes Qwen /models and gives region hint on 401', async () => {
    const fetcher = vi.fn(async (url: RequestInfo | URL) => {
      expect(String(url)).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/models');
      return new Response(JSON.stringify({ error: { message: 'invalid_api_key' } }), { status: 401 });
    });
    const res = await probeAIService(
      { id: 'qwen', key: 'sk-bad', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
      fetcher,
    );
    expect(res.ok).toBe(false);
    expect(res.message).toContain('百炼');
  });

  it('handles MiniMax HTTP 200 + base_resp.status_code 1004/1008/0 accurately', async () => {
    const authFail = await probeAIService(
      { id: 'minimax', key: 'mm-bad', baseUrl: 'https://api.minimaxi.com' },
      vi.fn(async () => new Response(JSON.stringify({ base_resp: { status_code: 1004, status_msg: 'login fail' } }), { status: 200 })),
    );
    expect(authFail.ok).toBe(false);
    expect(authFail.message).toContain('api.minimaxi.com');

    const lowBalance = await probeAIService(
      { id: 'minimax', key: 'mm-empty', baseUrl: 'https://api.minimaxi.com' },
      vi.fn(async () => new Response(JSON.stringify({ base_resp: { status_code: 1008 } }), { status: 200 })),
    );
    expect(lowBalance.ok).toBe(false);
    expect(lowBalance.message).toContain('余额不足');

    const ok = await probeAIService(
      { id: 'minimax', key: 'mm-good', baseUrl: 'https://api.minimaxi.com' },
      vi.fn(async () => new Response(JSON.stringify({ base_resp: { status_code: 0 }, files: [] }), { status: 200 })),
    );
    expect(ok.ok).toBe(true);
  });

  it('returns clear timeout message when probe aborts', async () => {
    const err = new Error('timeout');
    err.name = 'TimeoutError';
    const res = await probeAIService(
      { id: 'unirouter', key: 'ur-key', baseUrl: 'https://api.uni-router.net' },
      vi.fn(async () => { throw err; }),
    );
    expect(res.ok).toBe(false);
    expect(res.message).toContain('超时');
  });

  it('rejects MiniMax Coding Plan keys (sk-cp-) before falsely reporting media readiness', async () => {
    const fetcher = vi.fn();
    const res = await probeAIService(
      { id: 'minimax', key: 'sk-cp-demo-coding-plan-key', baseUrl: 'https://api.minimaxi.com' },
      fetcher,
    );
    expect(res.ok).toBe(false);
    expect(res.message).toContain('Coding Plan');
    expect(res.message).toContain('sk-api-');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
