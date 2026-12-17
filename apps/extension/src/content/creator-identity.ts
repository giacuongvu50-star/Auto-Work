import { CREATOR_ORIGIN, IDENTITY_MAX_AGE, IDENTITY_MESSAGE, IDENTITY_QUERY } from "../platforms/creator-identity";

let identity: { id: string; at: number } | null = null;
if (location.origin === CREATOR_ORIGIN) {
  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== CREATOR_ORIGIN || event.data?.type !== IDENTITY_MESSAGE) return;
    const { accountId, observedAt } = event.data;
    identity = typeof accountId === "string" && /^[a-f0-9]{24}$/.test(accountId) && Number.isFinite(observedAt) && observedAt <= Date.now() ? { id: accountId, at: observedAt } : null;
  });
  window.addEventListener("pagehide", () => { identity = null; });
  window.postMessage({ type: IDENTITY_QUERY }, CREATOR_ORIGIN);
}

export function currentCreatorId() {
  return identity && Date.now() - identity.at <= IDENTITY_MAX_AGE ? identity.id : null;
}
