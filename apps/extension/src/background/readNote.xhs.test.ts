import { afterEach, expect, it, vi } from "vitest";
import { COLLECTION_VERSION } from "../../../../packages/core/src/collection/accounts/collection";
import { readNoteTab } from "./readNote";

vi.mock("./creatorTab", () => ({
  openCreatorWorkspace: vi.fn(async () => ({ id: 9 })),
  closeCreatorWorkspace: vi.fn(async () => {}),
}));

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("小红书笔记管理页身份未就绪时刷新一次，再按作品 ID 读取", async () => {
  const task = {
    protocolVersion: COLLECTION_VERSION, taskId: "t", profileId: "p", accountId: "a", publishRecordId: "r",
    platform: "xiaohongshu" as const, expectedAccountId: "a".repeat(24), noteId: "b".repeat(24),
    url: "https://www.xiaohongshu.com/explore/" + "b".repeat(24),
  };
  const batch = { taskId: task.taskId, noteId: task.noteId } as never;
  const sendMessage = vi.fn()
    .mockResolvedValueOnce({ error: "笔记管理页尚未读取到当前创作者账号 ID；请刷新笔记管理页后重试" })
    .mockResolvedValue({ batch });
  const reload = vi.fn(async () => {});
  vi.stubGlobal("chrome", {
    tabs: { query: vi.fn(async () => []), sendMessage, reload, get: vi.fn(async () => ({ status: "complete" })) },
  });
  await expect(readNoteTab(task)).resolves.toBe(batch);
  expect(reload).toHaveBeenCalledExactlyOnceWith(9);
  expect(sendMessage).toHaveBeenCalledTimes(2);
});
it('A 登录时保留 B 的原任务，B 身份就绪后重新读取同一作品',async()=>{
  vi.useFakeTimers();
  const task={protocolVersion:COLLECTION_VERSION,taskId:'t',profileId:'p',accountId:'b',accountName:'账号 B',publishRecordId:'r',platform:'xiaohongshu' as const,expectedAccountId:'b'.repeat(24),noteId:'c'.repeat(24),url:'https://www.xiaohongshu.com/explore/'+'c'.repeat(24)};
  const batch={taskId:'t',noteId:task.noteId} as never;
  let reads=0,probes=0;
  const sendMessage=vi.fn(async(_id:number,message:{type:string})=>{
    if(message.type==='READ_NOTE')return ++reads===1?{access:{kind:'mismatch',observedAccountId:'a'.repeat(24)}}:{batch};
    if(message.type==='XHS_COLLECTION_LOGIN')return {ready:++probes===2};
    return {};
  });
  vi.stubGlobal('chrome',{tabs:{query:async()=>[],get:async()=>({windowId:2}),update:vi.fn(async()=>{}),sendMessage},windows:{update:vi.fn(async()=>{})}});
  const progress=vi.fn();const pending=readNoteTab(task,{progress});
  await vi.runAllTimersAsync();await expect(pending).resolves.toBe(batch);
  expect(sendMessage.mock.calls.filter(c=>c[1].type==='READ_NOTE')).toHaveLength(2);
  expect(progress.mock.calls.map(c=>c[0])).toEqual(['waiting_login','collecting']);
});
