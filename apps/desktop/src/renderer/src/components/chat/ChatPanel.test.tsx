// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { draftKey } from "./chatDrafts";
import ChatPanel, { type ChatItem } from "./ChatPanel";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("输入后立即切换、重建视图仍恢复各空间草稿，发送后只清当前空间", () => {
  const view = render(<ChatPanel {...props} profileId="draft-a" items={[]} />);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "A 还没写完的想法" } });
  view.rerender(<ChatPanel {...props} profileId="draft-b" items={[]} />);
  expect((screen.getByRole("combobox") as HTMLTextAreaElement).value).toBe("");
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "B 的另一件事" } });
  view.rerender(<ChatPanel {...props} profileId="draft-a" items={[]} />);
  expect((screen.getByRole("combobox") as HTMLTextAreaElement).value).toBe("A 还没写完的想法");
  view.unmount();
  render(<ChatPanel {...props} profileId="draft-b" items={[]} />);
  expect((screen.getByRole("combobox") as HTMLTextAreaElement).value).toBe("B 的另一件事");
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  expect(localStorage.getItem(draftKey("draft-b", props.currentSessionId))).toBeNull();
  expect(localStorage.getItem(draftKey("draft-a", props.currentSessionId))).toBe("A 还没写完的想法");
});

const props = {
  streaming: "", busy: false, mockMode: false, profileId: null, profileKind: null,
  error: null, sessions: [], currentSessionId: "session-1",
  onRetry: vi.fn(), onRegenerate: vi.fn(), onSwitchSession: vi.fn(),
  onNewSession: vi.fn(), onSend: vi.fn(), onCancel: vi.fn(), onOpenSettings: vi.fn(),
};

it("同一空间切换会话时隔离草稿、搜索和附件，切回只恢复原会话文字", async () => {
  vi.stubGlobal("gravity", {chat:{pickAttachments: async () => [{id:"a",name:"a.txt",size:5,ext:"txt"}]}});
  const view = render(<ChatPanel {...props} items={[]} />);
  const input = screen.getByRole("combobox") as HTMLTextAreaElement;
  fireEvent.change(input, {target:{value:"第一份草稿"}});
  fireEvent.click(screen.getByLabelText("附加文本文件"));
  await screen.findByLabelText("移除附件 a.txt");
  fireEvent.click(screen.getByLabelText("搜索消息"));
  fireEvent.change(screen.getByLabelText("搜索关键词"), {target:{value:"找不到"}});
  view.rerender(<ChatPanel {...props} currentSessionId="second" items={[]} />);
  expect(input.value).toBe("");
  expect(screen.queryByLabelText("搜索关键词")).toBeNull();
  expect(screen.queryByLabelText("移除附件 a.txt")).toBeNull();
  fireEvent.change(input, {target:{value:"第二份草稿"}});
  view.rerender(<ChatPanel {...props} items={[]} />);
  expect(input.value).toBe("第一份草稿");
  expect(screen.queryByLabelText("移除附件 a.txt")).toBeNull();
});

it("旧会话选取文件的延迟结果不进入新会话，失败时可以重试", async () => {
  let resolve!: (files: unknown[]) => void;
  const pending = new Promise<unknown[]>(r => { resolve = r; });
  const pickAttachments = vi.fn().mockReturnValueOnce(pending).mockRejectedValueOnce(new Error("read failed")).mockResolvedValueOnce([]);
  vi.stubGlobal("gravity", {chat:{pickAttachments}});
  const view = render(<ChatPanel {...props} items={[]} />);
  fireEvent.click(screen.getByLabelText("附加文本文件"));
  view.rerender(<ChatPanel {...props} currentSessionId="second" items={[]} />);
  await act(async () => resolve([{id:"a",name:"stale.txt",size:5,ext:"txt"}]));
  expect(screen.queryByLabelText("移除附件 stale.txt")).toBeNull();
  fireEvent.click(screen.getByLabelText("附加文本文件"));
  await screen.findByText(/无法添加附件/);
  await act(async () => { fireEvent.click(screen.getByText("重新选择")); });
  expect(screen.queryByText(/无法添加附件/)).toBeNull();
});

function messages(count: number): ChatItem[] {
  return Array.from({ length: count }, (_, index) => ({
    kind: "user" as const, id: `message-${index}`, content: `Message ${index}`,
  }));
}

it("renders every message in normal document flow, including long conversations", () => {
  const view = render(<ChatPanel {...props} items={messages(60)} />);
  const scrollArea = screen.getByTestId("chat-scroll-area");
  expect(scrollArea.children).toHaveLength(60);
  expect(scrollArea.children[0].textContent).toContain("Message 0");
  expect(scrollArea.children[59].textContent).toContain("Message 59");
  expect(Array.from(scrollArea.children).every((child) =>
    (child as HTMLElement).style.position !== "absolute")).toBe(true);
  expect(view.container.querySelector('[data-row-index]')).toBeNull();
});

it("starts at the latest message and leaves the viewport alone while reading or dragging", () => {
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(2000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(500);
  const items = messages(60);
  const view = render(<ChatPanel {...props} items={items} />);
  const scrollArea = screen.getByTestId("chat-scroll-area");
  expect(scrollArea.scrollTop).toBe(2000);

  scrollArea.scrollTop = 1000;
  fireEvent.scroll(scrollArea);
  view.rerender(<ChatPanel {...props} items={items} streaming="Growing answer" />);
  expect(scrollArea.scrollTop).toBe(1000);

  fireEvent.pointerDown(scrollArea);
  scrollArea.scrollTop = 900;
  fireEvent.scroll(scrollArea);
  view.rerender(<ChatPanel {...props} items={[...items, { kind: "assistant", id: "last", content: "Last" }]} />);
  expect(scrollArea.scrollTop).toBe(900);
  fireEvent.pointerUp(window);
  view.rerender(<ChatPanel {...props} items={[...items, { kind: "assistant", id: "last-2", content: "Last" }]} />);
  expect(scrollArea.scrollTop).toBe(900);

  view.rerender(<ChatPanel {...props} currentSessionId="session-2" items={messages(61)} />);
  expect(scrollArea.scrollTop).toBe(2000);
});

it('provides compact two-line input, grows with text and resets after sending', () => {
 render(<ChatPanel {...props} items={messages(1)} />);
 const input = screen.getByRole('combobox', {name:'输入消息'}) as HTMLTextAreaElement;
 expect(input.rows).toBe(2);
 Object.defineProperty(input,'scrollHeight',{configurable:true,value:220});
 fireEvent.change(input,{target:{value:'较长的内容\n第二行'}});
 expect(input.style.height).toBe('220px');
 fireEvent.click(screen.getByRole('button',{name:'发送'}));
 expect(input.style.height).toBe('');
});
it('shows recovered draft format errors without hiding their original detail', () => {
 render(<ChatPanel {...props} items={[
  {kind:'tool', id:'f', name:'prepare_content_handoff', ok:false, label:'工具参数不是合法 JSON', errorMessage:'原始参数格式错误'},
  {kind:'tool', id:'s', name:'prepare_content_handoff', ok:true, label:'草稿已完成', result:JSON.stringify({schema:'gravity.content-handoff.v1',profileId:'p',draft:{date:'2026-10-28',channel:'xiaohongshu',format:'note',mediaKind:'images',topic:'主题',goal:'分享',title:'标题',body:'正文'}})},
 ]} />);
 fireEvent.click(screen.getByText('草稿已重新整理，先前格式错误已恢复'));
 expect(screen.getByText('原始参数格式错误')).toBeTruthy();
});

it('方向未确认的行动卡失败显示可点的确认入口，不显示技术错误', () => {
 const onSend = vi.fn();
 render(<ChatPanel {...props} onSend={onSend} items={[
  {kind:'tool', id:'blocked', name:'prepare_content_handoff', ok:false, label:'推广方向还没确认。点下方的「确认这个方向」，确认后继续整理这张行动卡。'},
 ]} />);
 expect(screen.queryByText(/工具执行失败/)).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:/确认这个方向，继续整理/}));
 expect(onSend).toHaveBeenCalledWith(expect.stringContaining('确认这个方向'), []);
});

it('expands the whole conversation and restores with Escape without losing the draft', () => {
 const view = render(<ChatPanel {...props} items={messages(5)} />);
 fireEvent.change(screen.getByRole('combobox'), {target:{value:'保留这段草稿'}});
 fireEvent.click(screen.getByRole('button',{name:'放大对话区域'}));
 expect(view.container.querySelector('.gravity-chat-expanded')).toBeTruthy();
 expect(screen.getByRole('button',{name:'还原对话区域'}).getAttribute('aria-pressed')).toBe('true');
 fireEvent.keyDown(window,{key:'Escape'});
 expect(view.container.querySelector('.gravity-chat-expanded')).toBeNull();
 expect((screen.getByRole('combobox') as HTMLTextAreaElement).value).toBe('保留这段草稿');
});

it.each([{isComposing:true}, {keyCode:229}])('中文选词不误发送或退出放大对话：%j', composing => {
 const onSend=vi.fn();
 render(<ChatPanel {...props} onSend={onSend} items={messages(1)}/>);
 const input=screen.getByRole('combobox');
 fireEvent.change(input,{target:{value:'正在选择中文'}});
 fireEvent.click(screen.getByRole('button',{name:'放大对话区域'}));
 fireEvent.keyDown(input,{key:'Enter',...composing});
 expect(onSend).not.toHaveBeenCalled();
 fireEvent.keyDown(input,{key:'Escape',...composing});
 expect(screen.getByRole('button',{name:'还原对话区域'}).getAttribute('aria-pressed')).toBe('true');
 fireEvent.keyDown(input,{key:'Enter',shiftKey:true});
 expect(onSend).not.toHaveBeenCalled();
 fireEvent.keyDown(input,{key:'Enter',ctrlKey:true});
 expect(onSend).toHaveBeenCalledWith('正在选择中文',[]);
});

it('业务操作入口留在输入区，放大对话后仍可点击且不发送消息',()=>{
 const create=vi.fn();render(<ChatPanel {...props} guided items={[{kind:'assistant',id:'a',content:'安排已讨论。'}]} composerActions={<button onClick={create}>创建计划</button>}/>);
 fireEvent.click(screen.getByRole('button',{name:'放大对话区域'}));
 fireEvent.click(screen.getByRole('button',{name:'创建计划'}));
 expect(create).toHaveBeenCalledOnce();
 expect(screen.getByRole('button',{name:'创建计划'}).closest('.gravity-chat-composer')).toBeTruthy();
});
