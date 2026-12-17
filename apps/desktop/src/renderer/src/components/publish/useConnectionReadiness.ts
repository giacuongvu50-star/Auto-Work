import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GuideStage, MediaAccount } from "@gravity/core";
import { deriveReadiness, toHostSnapshot, type ConnectionStatusSnapshot, type HostSnapshot } from "./readiness";

type SafeCall<T> = { attempted: boolean; value?: T; error?: string };

/** 桥没接上时访问 window.gravity.* 会同步抛；这里统一兜住，并区分“没有这个桥”和“读取失败”。 */
async function safeCall<T>(run: (() => Promise<T> | T) | undefined): Promise<SafeCall<T>> {
  if (typeof run !== "function") return { attempted: false };
  try {
    return { attempted: true, value: await run() };
  } catch (error) {
    return { attempted: true, error: error instanceof Error ? error.message : "读取失败" };
  }
}

function normalizeStatus(raw: unknown): ConnectionStatusSnapshot {
  const value = (raw ?? {}) as Record<string, unknown>;
  return {
    embeddedPublishChannels: Array.isArray(value.embeddedPublishChannels) ? value.embeddedPublishChannels.filter((v): v is string => typeof v === "string") : undefined,
    embeddedChannels: Array.isArray(value.embeddedChannels) ? value.embeddedChannels.filter((v): v is string => typeof v === 'string') : [],
    online: value.online === true,
    publishReady: value.publishReady === true,
    pairCode: typeof value.pairCode === "string" ? value.pairCode : "",
    pairingPersistent: value.persistent === true,
    apiMode: value.apiMode === true,
    authenticated: value.authenticated === true,
    accountReadSupported: value.accountReadSupported === true,
    accountReadMessage: typeof value.accountReadMessage === "string" ? value.accountReadMessage : undefined,
    error: typeof value.error === "string" && value.error ? value.error : undefined,
  };
}

function gravity(): any {
  return (window as unknown as { gravity?: any }).gravity;
}

export interface ConnectionReadinessOptions {
  mode: "publish" | "collect";
  channel: import("@gravity/core").Channel | "all";
  taskId?: string;
  variantId?: string;
  accountId?: string;
  work?: { ready: boolean; detail: string };
  accountProfileValid?: boolean;
  /** 不在发布阶段时不必轮询连接状态；默认开启。 */
  enabled?: boolean;
}

/**
 * 作品发布阶段的 readiness。
 *
 * 只轮询便宜的 `collection:status`；宿主探测会跑 reg.exe / 扫浏览器配置，只在打开页面、
 * 回到窗口和向导点“重新检测”时读一次 —— 不把它挂进 2.5 秒轮询(docs/51 §4.1)。
 */
export function useConnectionReadiness(options: ConnectionReadinessOptions) {
  const { mode, channel, taskId, variantId, accountId, work, accountProfileValid } = options;
  const enabled = options.enabled !== false;
  const [status, setStatus] = useState<ConnectionStatusSnapshot | null>(null);
  const [accounts, setAccounts] = useState<MediaAccount[]>([]);
  const [host, setHost] = useState<HostSnapshot | null>(null);
  const [guideStage, setGuideStage] = useState<GuideStage | undefined>(undefined);
  const [accountsFailed, setAccountsFailed] = useState(false);
  const [login, setLogin] = useState<{ known: boolean; loggedIn: boolean; message?: string } | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const load = useCallback(async (opts: { host?: boolean; statusOnly?: boolean } = {}) => {
    const g = gravity();
    if (opts.statusOnly) {
      const next = await safeCall(g?.collection?.status);
      if (!alive.current || !next.attempted) return;
      if (next.error) {
        setError("暂时读不到浏览器连接状态");
        return;
      }
      if (next.value) {
        const normalized = normalizeStatus(next.value);
        setStatus(normalized);
        if (!normalized.online) setLogin(null);
        setError("");
      }
      return;
    }

    const [nextStatus, nextAccounts, nextHost, nextGuide] = await Promise.all([
      safeCall(g?.collection?.status),
      safeCall(g?.accounts?.list),
      opts.host === false ? Promise.resolve<SafeCall<unknown>>({ attempted: false }) : safeCall(g?.collection?.hostStatus),
      taskId
        ? safeCall<{ stage?: GuideStage }>(() => g?.workbench?.guide({ taskId, ...(variantId ? { variantId } : {}) }))
        : Promise.resolve<SafeCall<{ stage?: GuideStage }>>({ attempted: false }),
    ]);
    if (!alive.current) return;

    if (nextStatus.attempted) {
      if (nextStatus.error) {
        setError("暂时读不到浏览器连接状态");
      } else if (nextStatus.value) {
        const normalized = normalizeStatus(nextStatus.value);
        setStatus(normalized);
        setError("");
        if (normalized.online && channel !== "all" && !(mode === "publish" && normalized.embeddedPublishChannels?.includes(channel))) {
          void safeCall(() => g?.collection?.loginStatus?.(channel)).then((result) => {
            if (!alive.current) return;
            setLogin(result.attempted && result.value
              ? result.value as { known: boolean; loggedIn: boolean; message?: string }
              : null);
          });
        } else {
          setLogin(null);
        }
      }
    }
    if (nextAccounts.attempted) {
      if (nextAccounts.error) setAccountsFailed(true);
      else {
        setAccounts(Array.isArray(nextAccounts.value) ? nextAccounts.value as MediaAccount[] : []);
        setAccountsFailed(false);
      }
    }
    if (nextHost.attempted) setHost(toHostSnapshot(nextHost.value));
    if (nextGuide.attempted && nextGuide.value?.stage) setGuideStage(nextGuide.value.stage);
  }, [channel, mode, taskId, variantId]);

  useEffect(() => {
    if (!enabled) { setRefreshing(false); return; }
    setGuideStage(undefined);
    setRefreshing(true);
    void load({ host: true }).finally(() => { if (alive.current) setRefreshing(false); });
  }, [load, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => { void load({ statusOnly: true }); }, 2500);
    return () => clearInterval(timer);
  }, [load, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const g = gravity();
    const run = () => { void load(); };
    const focus = () => { void load({ host: true }); };
    const offs = [
      g?.plan?.onEvent?.(run),
      g?.chat?.onEvent?.(run),
      g?.mediaJobs?.onChanged?.(run),
      g?.creative?.onChanged?.(run),
      g?.publish?.subscribe?.(run),
    ].filter((off: unknown): off is () => void => typeof off === "function");
    window.addEventListener("focus", focus);
    return () => {
      offs.forEach((off) => off());
      window.removeEventListener("focus", focus);
    };
  }, [load, enabled]);

  const readiness = useMemo(() => deriveReadiness({
    mode,
    channel,
    status,
    host,
    accounts,
    accountId,
    guideStage,
    work,
    accountProfileValid,
    accountsFailed,
    login: login ?? undefined,
    error: error || undefined,
  }), [mode, channel, status, host, accounts, accountId, guideStage, work, accountProfileValid, accountsFailed, login, error]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try { await load({ host: true }); }
    finally { if (alive.current) setRefreshing(false); }
  }, [load]);

  return { readiness, status, accounts, host, guideStage, refreshing, error, refresh };
}

/** 只读宿主注册状态。采集面板已有自己的 status/accounts 轮询，不再重复拉一份。 */
export function useNativeHostStatus() {
  const [host, setHost] = useState<HostSnapshot | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const refresh = useCallback(async () => {
    const next = await safeCall(gravity()?.collection?.hostStatus);
    if (!alive.current) return;
    if (next.attempted && !next.error) setHost(toHostSnapshot(next.value));
  }, []);
  useEffect(() => {
    void refresh();
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);
  return { host, refresh };
}
