// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ReferenceImport from "./ReferenceImport";
afterEach(cleanup);
function setup(accounts: unknown[] = [{id:"real-a",channel:"xiaohongshu",displayName:"账号甲"},{id:"real-b",channel:"xiaohongshu",displayName:"账号乙"},{id:"dy-a",channel:"douyin",displayName:"抖音账号"},{id:"disabled",channel:"xiaohongshu",autoDisabled:true,displayName:"停用账号"}]) {
  const list = vi.fn().mockResolvedValue({items:[{platformNoteId:"note1",title:"收藏视频"}]});
  const collect = vi.fn().mockResolvedValue({inserted:1,skipped:0,errors:[]});
  Object.defineProperty(window,"gravity",{configurable:true,value:{accounts:{list:vi.fn().mockResolvedValue(accounts)},references:{list,collect}}});
  return {list,collect};
}
it("使用选择的真实账号读取并导入收藏，部分失败可重试", async () => {
  const m = setup(); const imported = vi.fn().mockResolvedValue(undefined);
  m.collect.mockResolvedValueOnce({inserted:0,skipped:0,errors:["下载失败"]});
  render(<ReferenceImport onImported={imported} onClose={vi.fn()} />);
  const account = await screen.findByRole("combobox",{name:"收藏账号"});
  expect(screen.queryByText("停用账号")).toBeNull();
  fireEvent.change(account,{target:{value:"real-b"}});
  fireEvent.click(screen.getByRole("button",{name:"读取收藏"}));
  fireEvent.click(await screen.findByRole("checkbox",{name:"收藏视频"}));
  fireEvent.click(screen.getByRole("button",{name:"导入所选（1）"}));
  await screen.findByRole("alert");
  await waitFor(()=>expect(imported).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole("button",{name:"导入所选（1）"}));
  await screen.findByText("已导入 1 项，跳过 0 项。");
  expect(m.list).toHaveBeenCalledWith({platform:"xiaohongshu",accountId:"real-b"});
  expect(m.collect).toHaveBeenLastCalledWith({platform:"xiaohongshu",accountId:"real-b",noteIds:["note1"]});
});
it("选择抖音账号时按抖音平台读取和导入", async () => {
  const m = setup();
  render(<ReferenceImport onImported={vi.fn()} onClose={vi.fn()} />);
  const account = await screen.findByRole("combobox",{name:"收藏账号"});
  expect(screen.getByRole("option",{name:"抖音 · 抖音账号"})).toBeTruthy();
  fireEvent.change(account,{target:{value:"dy-a"}});
  fireEvent.click(screen.getByRole("button",{name:"读取收藏"}));
  fireEvent.click(await screen.findByRole("checkbox",{name:"收藏视频"}));
  fireEvent.click(screen.getByRole("button",{name:"导入所选（1）"}));
  await waitFor(()=>expect(m.collect).toHaveBeenCalledWith({platform:"douyin",accountId:"dy-a",noteIds:["note1"]}));
  expect(m.list).toHaveBeenCalledWith({platform:"douyin",accountId:"dy-a"});
});
it("没有可用账号时提供账号中心入口，不调用收藏接口",async()=>{
  const m=setup([]),open=vi.fn();
  render(<ReferenceImport onImported={vi.fn()} onClose={vi.fn()} onOpenAccounts={open}/>);
  fireEvent.click(await screen.findByRole("button",{name:"前往账号中心"}));
  expect(open).toHaveBeenCalled(); expect(m.list).not.toHaveBeenCalled();
});
it("切换账号清空旧选择，关闭后晚到的导入结果不会刷新新页面",async()=>{
  const m=setup(),imported=vi.fn();
  const {unmount}=render(<ReferenceImport onImported={imported} onClose={vi.fn()}/>);
  await screen.findByRole("combobox");
  fireEvent.click(screen.getByRole("button",{name:"读取收藏"}));
  fireEvent.click(await screen.findByRole("checkbox"));
  fireEvent.change(screen.getByRole("combobox"),{target:{value:"real-b"}});
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"读取收藏"}));
  fireEvent.click(await screen.findByRole("checkbox"));
  let finish!: (value:unknown)=>void;
  m.collect.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  fireEvent.click(screen.getByRole("button",{name:"导入所选（1）"}));
  unmount();
  await act(async()=>finish({inserted:1,skipped:0,errors:[]}));
  expect(imported).not.toHaveBeenCalled();
});
