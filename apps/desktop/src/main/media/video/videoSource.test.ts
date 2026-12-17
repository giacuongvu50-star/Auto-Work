import { expect, it, vi } from "vitest";
import { resolveVideoSource } from "./videoSource";
it("uses the saved content format after the user changes creation type", async () => {
  const task = { id: "t", channel: "douyin", status: "review", contentId: "c", format: "note" } as never;
  expect((await resolveVideoSource("t", async () => task, async () => ({ id: "c", taskId: "t", channel: "douyin", format: "video_script" }) as never))?.format).toBe("video_script");
  await expect(resolveVideoSource("t", async () => ({ ...task as object, format: "video_script" }) as never, async () => ({ id: "c", taskId: "t", channel: "douyin", format: "note" }) as never)).rejects.toThrow("不是视频脚本");
});
it("视频来源使用真实任务渠道，不默认归成抖音", async () => {
  const task = { id: "b", channel: "bilibili", status: "review", format: "video_script" };
  const get = vi.fn(async () => task as never);
  expect(await resolveVideoSource("b", get)).toEqual(task);
  expect(get).toHaveBeenCalledWith("b");
});
it("不存在或已结束的任务不生成视频，无关联请求不猜来源", async () => {
  const get = vi.fn(async () => null);
  expect(await resolveVideoSource(undefined, get)).toBeNull();
  expect(get).not.toHaveBeenCalled();
  await expect(resolveVideoSource("gone", get)).rejects.toThrow("来源任务");
  await expect(resolveVideoSource("", get)).rejects.toThrow("有效");
  await expect(resolveVideoSource("done", async () => ({ status: "published" }) as never)).rejects.toThrow("已结束");
});

it.each(["note","article","answer"])("非视频任务 %s 不允许生成视频",async format=>{await expect(resolveVideoSource("t",async()=>({id:"t",status:"review",format}) as never)).rejects.toThrow("不是视频脚本");});
