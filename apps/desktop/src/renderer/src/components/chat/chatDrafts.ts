const prefix = "gravity:chat:draft:v2:";

export function legacyDraftKey(profileId: string | null) {
  return `gravity:chat:draft:${profileId ?? "_shared"}`;
}

function profilePrefix(profileId: string | null) {
  return prefix + encodeURIComponent(profileId ?? "_shared") + ":";
}

export function draftKey(profileId: string | null, sessionId: string | null) {
  return profilePrefix(profileId) + encodeURIComponent(sessionId ?? "_pending");
}

export function readDraft(key: string) {
  try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
}

export function writeDraft(key: string, text: string) {
  try {
    if (text) localStorage.setItem(key, text);
    else localStorage.removeItem(key);
    return true;
  } catch { return false; }
}

// The session deletion IPC supplies a globally unique session ID, without a profile.
export function clearSessionDraft(sessionId: string) {
  const suffix = ":" + encodeURIComponent(sessionId);
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(prefix) && key.endsWith(suffix)) localStorage.removeItem(key);
    }
  } catch { /* Storage may be unavailable. */ }
}

export function clearProfileDrafts(profileId: string) {
  try {
    localStorage.removeItem(legacyDraftKey(profileId));
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(profilePrefix(profileId))) localStorage.removeItem(key);
    }
  } catch { /* Storage may be unavailable. */ }
}
