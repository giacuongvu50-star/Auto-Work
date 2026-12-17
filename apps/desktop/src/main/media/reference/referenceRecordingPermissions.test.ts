import { expect, it, vi } from 'vitest';
import { grantReferenceRecording, installReferencePermissions } from './referenceRecordingPermissions';

function fixture(url = 'file:///private/recorder.html') {
  const handlers: Record<string, (...args: any[]) => unknown> = {};
  const session = {
    setPermissionRequestHandler: (h: any) => { handlers.request = h; },
    setPermissionCheckHandler: (h: any) => { handlers.check = h; },
    setDisplayMediaRequestHandler: (h: any) => { handlers.display = h; },
  };
  const recorder = { session, mainFrame: {}, getURL: () => url, isDestroyed: () => false };
  const target = { session, mainFrame: {}, getURL: () => 'https://www.douyin.com/video/1', isDestroyed: () => false };
  return { handlers, session, recorder, target };
}
it('没有录制操作时拒绝平台页面的所有捕获请求', () => {
  const { handlers, session, target } = fixture(); installReferencePermissions(session as any);
  const callback = vi.fn(); handlers.request(target, 'display-capture', callback, { isMainFrame: true }); expect(callback).toHaveBeenCalledWith(false);
  handlers.display({ frame: target.mainFrame, videoRequested: true, audioRequested: true }, callback); expect(callback).toHaveBeenLastCalledWith({});
});
it.each(['file:///private/recorder.html', 'file:///C:/Users/%E5%BC%A0%20%E4%B8%89/AppData/Local/Temp/%23ref/recorder.html'])('仅授权自有顶层录制页 %s，捕获指定标签页音画', url => {
  const { handlers, recorder, target } = fixture(url); const revoke = grantReferenceRecording(recorder as any, target as any, recorder.getURL());
  const callback = vi.fn(); handlers.request(recorder, 'display-capture', callback, { isMainFrame: true }); expect(callback).toHaveBeenLastCalledWith(true);
  handlers.request(target, 'display-capture', callback, { isMainFrame: true }); expect(callback).toHaveBeenLastCalledWith(false);
  handlers.request(recorder, 'display-capture', callback, { isMainFrame: false }); expect(callback).toHaveBeenLastCalledWith(false);
  handlers.request(recorder, 'media', callback, { isMainFrame: true, mediaTypes: ['audio'] }); expect(callback).toHaveBeenLastCalledWith(false);
  expect(handlers.check(recorder, 'media', '', { mediaType: 'audio' })).toBe(false);
  handlers.display({ frame: recorder.mainFrame, videoRequested: true, audioRequested: true }, callback);
  expect(callback).toHaveBeenLastCalledWith({ video: target.mainFrame, audio: target.mainFrame, enableLocalEcho: true });
  revoke(); handlers.display({ frame: recorder.mainFrame, videoRequested: true, audioRequested: true }, callback); expect(callback).toHaveBeenLastCalledWith({});
});
it('拒绝子框架、被导航的录制页、已销毁来源和仅请求视频的残缺捕获', () => {
  const { handlers, recorder, target } = fixture(); grantReferenceRecording(recorder as any, target as any, recorder.getURL());
  const callback = vi.fn();
  for (const request of [{ frame: {}, videoRequested: true, audioRequested: true }, { frame: recorder.mainFrame, videoRequested: true, audioRequested: false }]) { handlers.display(request, callback); expect(callback).toHaveBeenLastCalledWith({}); }
  recorder.getURL = () => 'https://example.com'; handlers.display({ frame: recorder.mainFrame, videoRequested: true, audioRequested: true }, callback); expect(callback).toHaveBeenLastCalledWith({});
  recorder.getURL = () => 'file:///private/recorder.html'; target.isDestroyed = () => true; handlers.display({ frame: recorder.mainFrame, videoRequested: true, audioRequested: true }, callback); expect(callback).toHaveBeenLastCalledWith({});
});
it('拒绝跨会话目标和同一会话并发录制', () => {
  const { recorder, target } = fixture(); expect(() => grantReferenceRecording(recorder as any, { ...target, session: {} } as any, recorder.getURL())).toThrow('会话不一致');
  const revoke = grantReferenceRecording(recorder as any, target as any, recorder.getURL());
  expect(() => grantReferenceRecording(recorder as any, target as any, recorder.getURL())).toThrow('正在录制'); revoke();
  expect(() => grantReferenceRecording(recorder as any, target as any, recorder.getURL())).not.toThrow();
});
