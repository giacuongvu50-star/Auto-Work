import { onSessionInvalidated } from './sessionWork';
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** 这些 mock 必须在 import 被测模块之前 hoist 完成 */
const state = vi.hoisted(() => ({ token: "enc:Zm9v" as string | null, deleted: [] as string[] }));

vi.mock("electron", () => ({
  app: { isPackaged: false },
  safeStorage: {
    isEncryptionAvailable: () => true,
    decryptString: () => "gt_stored_token",
    encryptString: () => Buffer.from("x"),
  },
}));

vi.mock("./storage", () => ({
  getSetting: (k: string) => {
    if (k === "api_base_url") return "http://127.0.0.1:3000";
    if (k === "auth_token") return state.token;
    if (k === "auth_token_base_url") return "http://127.0.0.1:3000";
    return null;
  },
  setSetting: vi.fn(),
  deleteSetting: (k: string) => {
    state.deleted.push(k);
    if (k === "auth_token") state.token = null;
  },
}));

vi.mock("./repo", () => ({ purgeExpiredAssets: vi.fn() }));
vi.mock("./migrateLocalData", () => ({ runMigrationIfNeeded: vi.fn() }));

// apiClient 保持**真实**实现:本文件断言的正是「令牌有没有进内存」(getApiToken),
// mock 掉被测对象就什么都没测到了
import { getApiToken, setApiToken } from "./apiClient";
import { resolveSession, signOut } from "./auth";

/**
 * `resolveSession()` 的令牌处置(2026-09-18 修复 b)。
 *
 * 改动的要点:**探针失败 ≠ 令牌失效**。原先只有探针成功才 setApiToken,服务端没起时
 * 令牌进不了内存 —— 受害者不是界面(界面本来就该给重试入口),而是不经过这次探针的
 * 后台任务:scheduler 里 currentProvider() 会判定「未登录」→ 走自有 Key →
 * 绕过平台计量与计费,而且服务端恢复后也不会自愈。
 *
 * 所以这里把两种失败正对着钉住:
 *   连不上 / 5xx → 令牌留着(并已进内存),错误照旧抛给 UI 走重试;
 *   401          → 才是真失效,内存与盘上都清掉。
 */

const stubFetch = (impl: () => Promise<Response>) => vi.stubGlobal("fetch", vi.fn(impl));

/** 复刻实机那一条:localhost 双栈地址全连不上,undici 抛 cause 为 AggregateError 的 TypeError */
const networkFailure = () =>
  Promise.reject(
    new TypeError("fetch failed", {
      cause: new AggregateError([new Error("connect ECONNREFUSED ::1:3000")]),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  state.token = "enc:Zm9v";
  state.deleted.length = 0;
  setApiToken(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  setApiToken(null);
});

describe("服务端探针失败(不是令牌的问题)", () => {
  it("连不上:仍抛错让 UI 显示重试,但令牌必须已经进内存", async () => {
    stubFetch(networkFailure);
    await expect(resolveSession()).rejects.toThrow();
    // 这两条是本修复的核心:后台任务据此才会走平台代理而不是自有 Key
    expect(getApiToken()).toBe("gt_stored_token");
    expect(state.deleted).not.toContain("auth_token"); // 网络问题不能把盘上的令牌也清掉
  });

  it("服务端 500(它自己的毛病):同样不清令牌", async () => {
    stubFetch(async () => new Response(JSON.stringify({ error: "boom" }), { status: 500 }));
    await expect(resolveSession()).rejects.toThrow();
    expect(getApiToken()).toBe("gt_stored_token");
    expect(state.deleted).not.toContain("auth_token");
  });
});

describe("令牌确实失效", () => {
  it("401:内存与盘上都清掉,回落未登录(唯一的清令牌条件)", async () => {
    stubFetch(async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 401 }));
    await expect(resolveSession()).resolves.toEqual({ email: null });
    expect(getApiToken()).toBeNull();
    expect(state.deleted).toContain("auth_token");
  });
});

describe("正常路径", () => {
  it("令牌有效:返回邮箱,令牌在内存", async () => {
    stubFetch(async () =>
      new Response(JSON.stringify({ user: { id: "u1", email: "dogfood@example.com" } }), { status: 200 }),
    );
    await expect(resolveSession()).resolves.toEqual({ email: "dogfood@example.com" });
    expect(getApiToken()).toBe("gt_stored_token");
  });

  it("盘上压根没有令牌:直接回未登录,不碰网络", async () => {
    state.token = null;
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(resolveSession()).resolves.toEqual({ email: null });
    expect(fetcher).not.toHaveBeenCalled();
    expect(getApiToken()).toBeNull();
  });
});

describe("账号切换时的在途请求", () => {
  it("旧会话探针晚到不能绑定到新令牌", async () => {
    let finish!: (response: Response) => void;
    stubFetch(() => new Promise<Response>(resolve => { finish = resolve; }));
    const pending = resolveSession();
    setApiToken("new-account-token");
    finish(new Response(JSON.stringify({ user: { id: "old", email: "old@example.com" } })));
    await expect(pending).rejects.toThrow("登录会话已变化");
    expect(getApiToken()).toBe("new-account-token");
  });
  it("登出立即清本地状态，晚到的登出响应不清除新登录", async () => {
    let finish!: (response: Response) => void;
    stubFetch(() => new Promise<Response>(resolve => { finish = resolve; }));
    setApiToken("gt_stored_token");
    const pending = signOut();
    expect(getApiToken()).toBeNull();
    expect(state.token).toBeNull();
    setApiToken("new-account-token");
    finish(new Response(JSON.stringify({ ok: true })));
    await pending;
    expect(getApiToken()).toBe("new-account-token");
  });
});

it('登出立即通知后台任务并清除旧工作空间指针',async()=>{
 const interrupted=vi.fn();const unsubscribe=onSessionInvalidated(interrupted);
 stubFetch(async()=>new Response(JSON.stringify({ok:true})));
 try{await signOut();expect(interrupted).toHaveBeenCalled();expect(state.deleted).toContain('active_profile_id');}finally{unsubscribe();}
});
