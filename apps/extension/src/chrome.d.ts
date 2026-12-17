/** 本插件使用的最小 Chrome API 类型，仅存储本机连接凭据。 */
interface ExtensionPort {
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}
declare const chrome: {
  debugger: {
    onEvent: { addListener(listener: (source: { tabId?: number }, method: string, params?: any) => void): void; removeListener(listener: (source: { tabId?: number }, method: string, params?: any) => void): void };
    attach(target: { tabId: number }, version: string): Promise<void>;
    detach(target: { tabId: number }): Promise<void>;
    sendCommand(target: { tabId: number }, method: string, params?: Record<string, unknown>): Promise<any>;
  };
  runtime: {
    onStartup: { addListener(listener: () => void): void };
    id: string;
    lastError?: { message?: string };
    getURL(path: string): string;
    getManifest(): { version: string };
    connectNative(name: string): ExtensionPort;
    sendMessage(message: unknown): Promise<unknown>;
    onMessage: { addListener(listener: (message: unknown, sender: { id?: string; url?: string; tab?: { id?: number } }, reply: (response: unknown) => void) => boolean | void): void };
  };
  storage: { local: {
    setAccessLevel(options: { accessLevel: "TRUSTED_CONTEXTS" }): Promise<void>;
    get(key: string): Promise<Record<string, unknown>>;
    set(value: Record<string, unknown>): Promise<void>;
    remove(key: string): Promise<void>;
  } };
  cookies: {
    getAllCookieStores(): Promise<{ id: string; tabIds: number[] }[]>;
    getAll(details: { url: string; storeId: string }): Promise<{ name: string; value: string }[]>;
  };
  alarms: {
    create(name: string, options: { periodInMinutes: number }): Promise<void>;
    clear(name: string): Promise<boolean>;
    onAlarm: { addListener(listener: (alarm: { name: string }) => void): void };
  };
  tabs: {
    onRemoved: { addListener(listener: (tabId: number) => void): void };
    create(options: { url: string; active?: boolean }): Promise<{ id?: number }>;
    update(tabId: number, options: { url?: string; active?: boolean }): Promise<unknown>;
    /** url 支持数组:一次查多个域名的标签(知乎的文章在 zhuanlan、回答/想法在 www) */
    query(query: { url?: string | string[]; active?: boolean; lastFocusedWindow?: boolean; windowId?: number }): Promise<{ id?: number; url?: string; active?: boolean; windowId?: number }[]>;
    /** 读单个标签的当前地址 —— 「导航过去了没有」只能这么问 */
    get(tabId: number): Promise<{ id?: number; url?: string; status?: string; windowId?: number }>;
    /** 重新加载这一页 —— 刷新后内容脚本与主世界的身份观察器会重新注入(见 `identityRecovery`) */
    reload(tabId: number, reloadProperties?: { bypassCache?: boolean }): Promise<void>;
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
    /** 关掉**一个标签**。与 windows.remove 不同:那个关整个窗口 */
    remove(tabId: number): Promise<void>;
  };
  webRequest: {
    onCompleted: { addListener(listener: (details: { url: string; tabId: number; initiator?: string; statusCode: number }) => void, filter: { urls: string[] }): void };
  };
  windows: {
    update(windowId: number, options: { state?: 'normal'; focused?: boolean }): Promise<unknown>;
    create(options: { url: string; focused: boolean; state: "minimized" }): Promise<{ id?: number }>;
    remove(windowId: number): Promise<void>;
  };
};
