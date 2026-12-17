import { beforeEach, expect, it, vi } from "vitest";
import { win32, posix } from "node:path";
const state = vi.hoisted(() => ({ windows: false, files: new Map<string,string>(), set: vi.fn() }));
vi.mock("node:path", async () => {
 const actual = await vi.importActual<typeof import("node:path")>("node:path");
 return { ...actual, join: (...parts: string[]) => (state.windows ? actual.win32 : actual.posix).join(...parts) };
});
vi.mock("node:fs", () => ({ existsSync: (p:string)=>state.files.has(p), readFileSync: (p:string)=>state.files.get(p) }));
vi.mock("node:tls", () => ({ getCACertificates:()=>["public-root"], setDefaultCACertificates:state.set }));
import { loadAppCertificates } from "./certificateTrust";
beforeEach(()=>{state.files.clear();state.set.mockReset();});
it.each([false,true])("loads app-private trust with native path separators (Windows=%s)",windows=>{
 state.windows=windows;
 const path=windows?win32:posix;
 const root=windows?'C:\\Users\\测试用户\\AppData\\Roaming\\@gravity\\desktop':'/home/test/.config/gravity';
 expect(loadAppCertificates(root)).toBe(0);expect(state.set).not.toHaveBeenCalled();
 state.files.set(path.join(root,"certs","ca.pem"),"enterprise-ca");
 state.files.set(path.join(root,"certs","local.pem"),"local-ca");
 expect(loadAppCertificates(root)).toBe(2);
 expect(state.set).toHaveBeenCalledWith(["public-root","enterprise-ca","local-ca"]);
});
