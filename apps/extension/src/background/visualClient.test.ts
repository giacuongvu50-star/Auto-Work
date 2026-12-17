import { expect, it, vi } from 'vitest';
import { VisualClient } from './visualClient';
import type { BrowserVisionRequest } from '../../../../packages/core/src/platforms/browser/browser-vision';
const request: BrowserVisionRequest = { goal: '读数', mode: 'read', frame: 'f1', fields: {}, history: [], image: { dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(150000), width: 1000, height: 800 } };
it('transfers a large screenshot below native frame limit and waits for each acknowledgment', async () => {
  const sent: any[] = [];
  const client = new VisualClient((m: any) => {
    sent.push(m);
    queueMicrotask(() => client.receive(m.type === 'VISUAL_CHUNK' ? { type: 'VISUAL_REPLY', id: m.id, offset: m.offset + m.data.length }
      : { type: 'VISUAL_REPLY', id: m.id, result: { frame: 'f1', action: { kind: 'done', data: {} } } }));
  });
  expect((await client.decide(request)).action.kind).toBe('done');
  expect(sent.filter(m => m.type === 'VISUAL_CHUNK')).toHaveLength(3);
  expect(sent.every(m => JSON.stringify(m).length < 128 * 1024)).toBe(true);
  expect(sent.at(-1).request.image.dataUrl).toBeUndefined();
});
it('disconnect rejects immediately without waiting model timeout', async () => {
  const client = new VisualClient(vi.fn());
  const pending = client.decide(request); client.disconnect();
  await expect(pending).rejects.toThrow('中断');
});
it('wrong chunk acknowledgment cannot advance to model request', async () => {
  const sent: any[] = [];
  const client = new VisualClient((m: any) => { sent.push(m); if (m.type === 'VISUAL_CHUNK') queueMicrotask(() => client.receive({ type: 'VISUAL_REPLY', id: m.id, offset: 1 })); });
  await expect(client.decide(request)).rejects.toThrow('未确认');
  expect(sent.some(m => m.type === 'VISUAL_DECIDE')).toBe(false);
  expect(sent.at(-1).type).toBe('VISUAL_CANCEL');
});
