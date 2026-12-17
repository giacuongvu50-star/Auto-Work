import { validateBrowserVisionRequest, parseBrowserVisionDecision } from '@gravity/core';
import { apiBaseUrl, getApiToken } from '../apiClient';
import { validateApiBaseUrl } from '../apiTransport';

/** Chunk screenshots below the existing 128 KiB native-host frame limit. One image in flight. */
export class VisualBridge {
  private send: ((message: unknown) => void) | null = null;
  private pending: { id: string; text: string; touched: number } | null = null;
  private controller: AbortController | null = null;
  private activeId: string | null = null;
  connect(send: (message: unknown) => void) { this.disconnect(); this.send = send; }
  disconnect() { this.controller?.abort(); this.controller = null; this.activeId = null; this.pending = null; this.send = null; }
  receive(raw: unknown) {
    const m = raw as { type?: string; id?: string; data?: string; offset?: number; request?: unknown };
    if (!m?.type?.startsWith('VISUAL_')) return false;
    const send = this.send;
    if (!send || typeof m.id !== 'string' || !/^[\w-]{1,100}$/.test(m.id)) return true;
    try {
      if (m.type === 'VISUAL_CANCEL') { if (this.pending?.id === m.id) this.pending = null; if (this.activeId === m.id) this.controller?.abort(); return true; }
      if (m.type === 'VISUAL_CHUNK') {
        if (this.controller) throw Error('正在识别上一张画面');
        if (this.pending && Date.now() - this.pending.touched > 90_000) this.pending = null;
        if (!this.pending) {
          if (m.offset !== 0) throw Error('截图传输顺序错误');
          this.pending = { id: m.id, text: '', touched: Date.now() };
        }
        const p = this.pending;
        if (p.id !== m.id || m.offset !== p.text.length || typeof m.data !== 'string' || !m.data.length || m.data.length > 60000 || p.text.length + m.data.length > 3_500_000) throw Error('截图分块无效');
        p.text += m.data; p.touched = Date.now();
        send({ type: 'VISUAL_REPLY', id: m.id, offset: p.text.length });
      } else if (m.type === 'VISUAL_DECIDE') {
        const p = this.pending;
        if (!p || p.id !== m.id || this.controller) throw Error('截图尚未完整传输');
        const metadata = m.request as { image?: object };
        const request = validateBrowserVisionRequest({ ...metadata, image: { ...metadata?.image, dataUrl: p.text } });
        this.pending = null;
        const controller = new AbortController(); this.controller = controller; this.activeId = m.id;
        const base = validateApiBaseUrl(apiBaseUrl() ?? ''), token = getApiToken();
        if (!base || !token) { this.controller = null; this.activeId = null; throw Error('请先登录 Gravity 服务'); }
        // Do not await in native-message dispatcher: cancellation and task heartbeats must still run.
        void (async () => {
          try {
            const response = await fetch(`${base}/api/v1/proxy/browser-vision`, {
              method: 'POST', redirect: 'error',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
              body: JSON.stringify(request), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]),
            });
            if (!response.ok) throw Error(`视觉服务未完成请求（${response.status}）`);
            const body = await response.json();
            const result = parseBrowserVisionDecision(body.result, request);
            if (this.send === send && !controller.signal.aborted && getApiToken() === token && validateApiBaseUrl(apiBaseUrl() ?? '') === base) send({ type: 'VISUAL_REPLY', id: m.id, result });
          } catch (error) {
            if (this.send === send && !controller.signal.aborted) send({ type: 'VISUAL_REPLY', id: m.id, error: error instanceof Error ? error.message : '画面识别失败' });
          } finally { if (this.controller === controller) { this.controller = null; this.activeId = null; } }
        })();
      }
    } catch (error) {
      this.pending = null;
      send({ type: 'VISUAL_REPLY', id: m.id, error: error instanceof Error ? error.message : '视觉通信失败' });
    }
    return true;
  }
}
