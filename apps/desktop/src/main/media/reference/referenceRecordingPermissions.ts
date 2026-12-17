import type { Session, WebContents } from 'electron';

const grants = new WeakMap<Session, { recorder: WebContents; target: WebContents; url: string }>();

/** 第三方页面始终拒绝；仅应用创建的顶层录制页可以捕获指定参考标签页。 */
export function installReferencePermissions(session: Session): void {
  session.setPermissionRequestHandler((wc, permission, callback, details) => {
    const grant = grants.get(session);
    callback(Boolean(grant && wc === grant.recorder && !wc.isDestroyed()
      && wc.getURL() === grant.url && details.isMainFrame !== false
      && (permission === 'display-capture' || permission === 'media' && !('mediaTypes' in details && details.mediaTypes?.length))));
  });
  session.setPermissionCheckHandler((wc, permission, _origin, details) => {
    const grant = grants.get(session);
    return Boolean(grant && wc === grant.recorder && !wc.isDestroyed() && wc.getURL() === grant.url
      && (String(permission) === 'display-capture' || permission === 'media' && details.mediaType === 'unknown'));
  });
  session.setDisplayMediaRequestHandler((request, callback) => {
    const grant = grants.get(session);
    if (!grant || grant.recorder.isDestroyed() || grant.target.isDestroyed()
      || request.frame !== grant.recorder.mainFrame || grant.recorder.getURL() !== grant.url
      || !request.videoRequested || !request.audioRequested) { callback({}); return; }
    try {
      callback({ video: grant.target.mainFrame, audio: grant.target.mainFrame, enableLocalEcho: true });
    } catch { callback({}); }
  });
}

export function grantReferenceRecording(recorder: WebContents, target: WebContents, url: string): () => void {
  if (recorder.session !== target.session) throw Error('录制页与参考页的会话不一致');
  const session = recorder.session;
  if (grants.has(session)) throw Error('当前参考窗口正在录制，请完成后重试');
  const grant = { recorder, target, url };
  grants.set(session, grant);
  installReferencePermissions(session);
  return () => { if (grants.get(session) === grant) grants.delete(session); };
}
