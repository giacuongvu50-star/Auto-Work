// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { useAssetPages } from "./useAssetPages";
afterEach(cleanup);
it("搜索请求乱序返回不会覆盖最新结果，下一页按 ID 去重", async () => {
  const waiting = new Map<string, (page: unknown) => void>();
  const page = vi.fn((options: { query: string; cursor?: string }) => new Promise(resolve => waiting.set(options.cursor ?? options.query, resolve)));
  Object.defineProperty(window, "gravity", {configurable:true,value:{assets:{page}}});
  const {result,rerender}=renderHook(({query})=>useAssetPages("real",query,"all"),{initialProps:{query:"old"}});
  await waitFor(()=>expect(waiting.has("old")).toBe(true));
  rerender({query:"new"});await waitFor(()=>expect(waiting.has("new")).toBe(true));
  await act(async()=>waiting.get("new")!({assets:[{id:"new"}],total:2,nextCursor:"next"}));
  await act(async()=>waiting.get("old")!({assets:[{id:"old"}],total:1,nextCursor:null}));
  expect(result.current.assets.map(a=>a.id)).toEqual(["new"]);
  act(()=>{void result.current.loadMore();});
  await act(async()=>waiting.get("next")!({assets:[{id:"new"},{id:"second"}],total:2,nextCursor:null}));
  expect(result.current.assets.map(a=>a.id)).toEqual(["new","second"]);
});
