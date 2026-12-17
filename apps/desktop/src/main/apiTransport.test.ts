import { afterEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ app: { isPackaged: false }, base: "https://a.example", values: new Map<string,string>() }));
vi.mock("electron", () => ({ app: state.app, safeStorage: { isEncryptionAvailable: () => true, encryptString: (s:string) => Buffer.from(s), decryptString: (b:Buffer) => b.toString() } }));
vi.mock("./storage", () => ({ getSetting: (k:string) => k === "api_base_url" ? state.base : state.values.get(k) ?? null, setSetting: (k:string,v:string) => state.values.set(k,v), deleteSetting: (k:string) => state.values.delete(k) }));
vi.mock("./chat/memory/chatMirror", () => ({ closeChatMirror: vi.fn(), bindChatMirror: vi.fn() }));
vi.mock("./repo", () => ({ purgeExpiredAssets: vi.fn() }));
vi.mock("./migrateLocalData", () => ({ runMigrationIfNeeded: vi.fn() }));
import { validateApiBaseUrl } from "./apiTransport";
import { api, apiV1, getApiToken, setApiToken } from "./apiClient";
import { resolveSession } from "./auth";
afterEach(() => { setApiToken(null); state.app.isPackaged=false; state.base="https://a.example"; state.values.clear(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
it("packaged builds require HTTPS even with development env; only local development HTTP is allowed", () => {
  expect(validateApiBaseUrl("http://localhost:3000/api/v1")).toBe("http://localhost:3000");
  for(const value of ["http://example.com", "http://localhost.attacker.example", "https://user:pass@example.com", "file:///tmp/test", "https://example.com?x=1"])expect(()=>validateApiBaseUrl(value)).toThrow();
  state.app.isPackaged=true; vi.stubEnv("NODE_ENV","development");
  for(const value of ["http://localhost:3000","http://127.0.0.1:3000","http://example.com"])expect(()=>validateApiBaseUrl(value)).toThrow("HTTPS");
  expect(validateApiBaseUrl("https://example.com/api/v1/")).toBe("https://example.com");
});
it("old HTTP settings cannot send login passwords or authenticated business requests", async () => {
  state.app.isPackaged=true; state.base="http://example.com";
  const fetcher=vi.fn(); vi.stubGlobal("fetch",fetcher);
  await expect(api.login("u@example.com","password")).rejects.toThrow("HTTPS");
  setApiToken("secret"); await expect(apiV1.getActiveProfile()).rejects.toThrow("HTTPS");
  expect(fetcher).not.toHaveBeenCalled();
});
it("service change never sends the previous service's token; API requests reject redirects", async () => {
  setApiToken("old-secret"); state.base="https://b.example";
  expect(getApiToken()).toBeNull();
  const fetcher=vi.fn().mockResolvedValue(Response.json({})); vi.stubGlobal("fetch",fetcher);
  await apiV1.getActiveProfile();
  expect(fetcher.mock.calls[0][1].headers.Authorization).toBeUndefined();
  expect(fetcher.mock.calls[0][1].redirect).toBe("error");
});
it("restoring a token with a different or missing saved service binding forces re-login without sending it", async () => {
  state.values.set("auth_token",`enc:${Buffer.from("old-secret").toString("base64")}`);
  state.values.set("auth_token_base_url","https://b.example");
  const fetcher=vi.fn(); vi.stubGlobal("fetch",fetcher);
  expect(await resolveSession()).toEqual({email:null}); expect(fetcher).not.toHaveBeenCalled();
  state.values.set("auth_token",`enc:${Buffer.from("legacy-secret").toString("base64")}`);
  state.values.delete("auth_token_base_url");
  expect(await resolveSession()).toEqual({email:null}); expect(fetcher).not.toHaveBeenCalled();
});
