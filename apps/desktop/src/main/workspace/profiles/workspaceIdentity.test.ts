import { beforeEach, expect, it, vi } from 'vitest';
const values = vi.hoisted(() => new Map<string, string>());
vi.mock('../../storage', () => ({ getSetting: (k: string) => values.get(k) ?? null, setSetting: (k: string, v: string) => values.set(k, v) }));
import { workspaceHeaders } from './workspaceIdentity';
import { apiV1, setApiToken } from '../../apiClient';
beforeEach(() => { values.clear(); values.set('api_base_url', 'http://127.0.0.1:3000'); });
it('persists the installation ID across module reloads', async () => {
  const first = workspaceHeaders();
  expect(first['X-Gravity-Workspace-Device']).toMatch(/^[a-f0-9-]{36}$/);
  vi.resetModules();
  expect((await import('./workspaceIdentity')).workspaceHeaders()).toEqual(first);
});
it('keeps the same workspace header after sign-out and token replacement', async () => {
  const fetch = vi.fn(async () => Response.json({ profile: null })); vi.stubGlobal('fetch', fetch);
  try {
    setApiToken('first'); await apiV1.getActiveProfile();
    setApiToken(null); setApiToken('second'); await apiV1.getActiveProfile();
    const headers = fetch.mock.calls.map(c => (c as unknown as [string, RequestInit])[1].headers as Record<string, string>);
    expect(headers[0]['X-Gravity-Workspace-Device']).toBe(headers[1]['X-Gravity-Workspace-Device']);
    expect(headers[0].Authorization).not.toBe(headers[1].Authorization);
  } finally { setApiToken(null); vi.unstubAllGlobals(); }
});
