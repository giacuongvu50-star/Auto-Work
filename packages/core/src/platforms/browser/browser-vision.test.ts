import { describe, expect, it } from 'vitest';
import { parseBrowserVisionDecision, validateBrowserVisionRequest, type BrowserVisionRequest } from './browser-vision';
const request: BrowserVisionRequest = { goal: '读取账号', mode: 'read', frame: 'f1', image: { dataUrl: 'data:image/jpeg;base64,AAAA', width: 1200, height: 800 }, fields: { title: '标题' }, history: [] };
describe('visual decision boundary', () => {
  it('accepts explicit missing values without inventing numbers', () => expect(parseBrowserVisionDecision({ frame: 'f1', action: { kind: 'done', data: { followers: null } } }, request).action.kind).toBe('done'));
  it.each(['click', 'type', 'upload'])('read task rejects %s', kind => expect(() => parseBrowserVisionDecision({ frame: 'f1', action: { kind, x: .4, y: .5, label: '按钮', field: 'title', files: ['x'] } }, request)).toThrow('只读'));
  it('rejects stale screenshots', () => expect(() => parseBrowserVisionDecision({ frame: 'old', action: { kind: 'wait' } }, request)).toThrow('截图'));
  it.each(['发布', '删除', '关注', 'submit'])('rejects consequential action %s before permit', label => expect(() => parseBrowserVisionDecision({ frame: 'f1', action: { kind: 'click', x: .5, y: .5, label } }, { ...request, mode: 'edit' })).toThrow());
  it.each([-1, 0, 1, 1.5, NaN, '0.5'])('rejects invalid coordinate %s', x => expect(() => parseBrowserVisionDecision({ frame: 'f1', action: { kind: 'click', x, y: .5, label: '编辑' } }, { ...request, mode: 'edit' })).toThrow());
  it('cannot inject arbitrary text or file paths', () => {
    expect(() => parseBrowserVisionDecision({ frame: 'f1', action: { kind: 'type', x: .5, y: .5, label: '标题', field: 'secret' } }, { ...request, mode: 'edit' })).toThrow('字段');
    expect(() => parseBrowserVisionDecision({ frame: 'f1', action: { kind: 'upload', x: .5, y: .5, label: '上传', files: ['/etc/passwd'] } }, { ...request, mode: 'edit', files: ['media-0.png'] })).toThrow('素材');
  });
  it('rejects non-image URLs, excessive history and malformed request', () => {
    expect(validateBrowserVisionRequest(request)).toBe(request);
    expect(() => validateBrowserVisionRequest({ ...request, image: { ...request.image, dataUrl: 'https://evil.test/screenshot' } })).toThrow();
    expect(() => validateBrowserVisionRequest({ ...request, history: Array(41).fill('x') })).toThrow();
    expect(() => validateBrowserVisionRequest(null)).toThrow();
  });
});
