import { parseBrowserVisionDecision, type BrowserVisionRequest, type BrowserVisionDecision } from '../../../../packages/core/src/platforms/browser/browser-vision';

export class VisualClient {
  private pending = new Map<string, { resolve(value: any): void; reject(reason: Error): void }>();
  constructor(private send: (value: unknown) => void) {}
  receive(raw: unknown) {
    const m = raw as { type?: string; id?: string; error?: string };
    if (m?.type !== 'VISUAL_REPLY') return false;
    const waiter = this.pending.get(m.id ?? '');
    if (waiter) { this.pending.delete(m.id!); m.error ? waiter.reject(Error(m.error)) : waiter.resolve(m); }
    return true;
  }
  disconnect() { for (const p of this.pending.values()) p.reject(Error('浏览器连接已中断')); this.pending.clear(); }
  private exchange(id: string, message: unknown, signal?: AbortSignal): Promise<any> {
    return new Promise((resolve, reject) => {
      const done = (error?: Error, value?: unknown) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); this.pending.delete(id); error ? reject(error) : resolve(value); };
      const abort = () => done(Error('视觉任务已取消'));
      const timer = setTimeout(() => done(Error('画面识别超时，页面已保留')), 65_000);
      this.pending.set(id, { resolve: v => done(undefined, v), reject: e => done(e) });
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) { abort(); return; }
      try { this.send(message); } catch (error) { done(error instanceof Error ? error : Error('Gravity 未连接')); }
    });
  }
  async decide(request: BrowserVisionRequest, signal?: AbortSignal): Promise<BrowserVisionDecision> {
    const id = crypto.randomUUID();
    const { dataUrl, ...size } = request.image;
    try {
      for (let offset = 0; offset < dataUrl.length; offset += 60000) {
        const data = dataUrl.slice(offset, offset + 60000);
        const ack = await this.exchange(id, { type: 'VISUAL_CHUNK', id, offset, data }, signal);
        if (ack.offset !== offset + data.length) throw Error('截图传输未确认');
      }
      const response = await this.exchange(id, { type: 'VISUAL_DECIDE', id, request: { ...request, image: size } }, signal);
      return parseBrowserVisionDecision(response.result, request);
    } catch (error) {
      try { this.send({ type: 'VISUAL_CANCEL', id }); } catch { /* disconnected */ }
      throw error;
    }
  }
}
