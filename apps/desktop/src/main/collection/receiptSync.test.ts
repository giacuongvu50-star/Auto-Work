import { expect, it, vi } from "vitest";
import type { PublishJob } from "@gravity/core";
import { ReceiptSync } from "./receiptSync";
const job = (id: string, phase = "reviewing") => ({id,channel:"xiaohongshu",payload:{extension:{phase,submittedAt:1,updatedAt:1}}}) as PublishJob;
function setup(jobs = [job("one")]) {
  let now = 60_001;
  const deps={ready:vi.fn(()=>true),context:vi.fn(()=>"session"),list:vi.fn(async()=>jobs),inspect:vi.fn(async()=>{}),now:()=>now};
  return {deps,sync:new ReceiptSync(deps),advance:(ms:number)=>{now+=ms;}};
}
it("审核回执每分钟核对，串行轮换；不依赖自动发布开关",async()=>{
  const s=setup([job("one"),job("two")]);
  await s.sync.tick(); expect(s.deps.inspect).toHaveBeenLastCalledWith("one");
  await s.sync.tick(); expect(s.deps.inspect).toHaveBeenLastCalledWith("two");
  await s.sync.tick(); expect(s.deps.inspect).toHaveBeenCalledTimes(2);
  s.advance(60_000);await s.sync.tick();expect(s.deps.inspect).toHaveBeenCalledTimes(3);
});
it("插件忙或不支持后台核对时不读取任务",async()=>{
  const s=setup();s.deps.ready.mockReturnValue(false);await s.sync.tick();expect(s.deps.list).not.toHaveBeenCalled();
});
it("只核对提交后的审核及未知结果，不触碰已发布、未提交和需要人工处理的任务",async()=>{
  const s=setup([job("published","published"),job("action","needs_action"),{...job("no-submit"),payload:{extension:{phase:"reviewing"}}} as PublishJob,{...job("record"),publishRecordId:"record"}, {...job("zhihu"),channel:"zhihu"}]);
  await s.sync.tick();expect(s.deps.inspect).not.toHaveBeenCalled();
});
it.each(['bilibili','douyin'] as const)('%s完成平台验证后自动核对原任务，收到发布记录后停止',async channel=>{
  const pending = {...job('verified','unknown'),channel};
  const s=setup([pending]);
  await s.sync.tick();expect(s.deps.inspect).not.toHaveBeenCalled();
  s.advance(240_000);await s.sync.tick();expect(s.deps.inspect).toHaveBeenCalledWith('verified');
  await s.sync.tick();expect(s.deps.inspect).toHaveBeenCalledTimes(1);
  pending.publishRecordId='receipt';
  s.advance(300_000);await s.sync.tick();expect(s.deps.inspect).toHaveBeenCalledTimes(1);
});
it("未知结果每五分钟复查，失败不会连续派发",async()=>{
  const s=setup([job("unknown","unknown")]);await s.sync.tick();expect(s.deps.inspect).not.toHaveBeenCalled();
  s.advance(240_000);s.deps.inspect.mockRejectedValueOnce(new Error("busy"));await s.sync.tick();await s.sync.tick();expect(s.deps.inspect).toHaveBeenCalledTimes(1);
});
it("异步读取期间切换账号或档案不派发旧任务",async()=>{
  const s=setup();let resolve!:(jobs:PublishJob[])=>void;
  s.deps.list.mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));const pending=s.sync.tick();
  await s.sync.tick();expect(s.deps.list).toHaveBeenCalledTimes(1);
  s.deps.context.mockReturnValue("new-session");resolve([job("one")]);await pending;expect(s.deps.inspect).not.toHaveBeenCalled();
});
