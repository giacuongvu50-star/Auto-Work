// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import CopyGenerationGuide from "./CopyGenerationGuide";

afterEach(() => { cleanup(); localStorage.clear(); });
it("选择与手动补充组合提交，用户输入优先，打开表单不直接生成", () => {
  const onGenerate = vi.fn();
  render(<CopyGenerationGuide scope="p:plan:t1" busy={false} onGenerate={onGenerate} onCancel={vi.fn()} />);
  expect(onGenerate).not.toHaveBeenCalled();
  expect((screen.getByRole("button", { name: "生成文案" }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: /介绍新东西/ }));
  fireEvent.click(screen.getByRole("button", { name: "简短说清" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "不用最后总结适合谁" } });
  fireEvent.click(screen.getByRole("button", { name: "生成文案" }));
  expect(onGenerate).toHaveBeenCalledWith(expect.stringContaining("介绍新东西"));
  expect(onGenerate.mock.calls[0][0]).toContain("100—200");
  expect(onGenerate.mock.calls[0][0]).toContain("冲突时，以此为准");
  expect(onGenerate.mock.calls[0][0]).toContain("不用最后总结适合谁");
});
it("支持只写要求，任务切换和重新打开不会串用选择", () => {
  const props = { busy: false, onGenerate: vi.fn(), onCancel: vi.fn() };
  const view = render(<CopyGenerationGuide {...props} scope="p:plan:a" />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "像朋友聊天" } });
  fireEvent.click(screen.getByRole("button", { name: "生成文案" }));
  expect(props.onGenerate.mock.calls[0][0]).toContain("像朋友聊天");
  view.rerender(<CopyGenerationGuide {...props} scope="p:plan:b" />);
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
  view.unmount();
  render(<CopyGenerationGuide {...props} scope="p:plan:a" />);
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("像朋友聊天");
});
it("生成中不允许再次提交或改变选择", () => {
  render(<CopyGenerationGuide scope="p:plan:t" busy onGenerate={vi.fn()} onCancel={vi.fn()} />);
  expect((screen.getByRole("button", { name: "正在生成并审校…" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).disabled).toBe(true);
  expect(screen.getByRole("button", { name: /介绍新东西/ }).closest("fieldset")?.disabled).toBe(true);
});

it("视频使用表达方式和时长，已有想法时不重复输入，也不提交旧备注",()=>{
 localStorage.setItem('gravity:workshop:copy-guide:p:plan:video:video:note','旧的推广备注');
 const onGenerate=vi.fn();render(<CopyGenerationGuide scope="p:plan:video" context="video" hasCreativeIntent busy={false} onGenerate={onGenerate} onCancel={vi.fn()}/>);
 expect(screen.queryByRole('textbox')).toBeNull();expect(screen.queryByRole('button',{name:/介绍新东西/})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'生成脚本'}));expect(onGenerate).toHaveBeenLastCalledWith('');
 fireEvent.click(screen.getByRole('button',{name:/生活记录/}));fireEvent.click(screen.getByRole('button',{name:'30—60 秒'}));fireEvent.click(screen.getByRole('button',{name:'生成脚本'}));
 expect(onGenerate.mock.lastCall?.[0]).toContain('30—60秒');expect(onGenerate.mock.lastCall?.[0]).not.toContain('旧的推广备注');expect(onGenerate.mock.lastCall?.[0]).not.toContain('100—200');
});
it("个人图文选项面向经历与观点，切换形式不沿用产品选项",()=>{
 const props={scope:'same',busy:false,onGenerate:vi.fn(),onCancel:vi.fn()};const view=render(<CopyGenerationGuide {...props} context="product"/>);
 fireEvent.click(screen.getByRole('button',{name:/介绍新东西/}));fireEvent.change(screen.getByRole('textbox'),{target:{value:'产品介绍备注'}});
 view.rerender(<CopyGenerationGuide {...props} context="personal"/>);
 expect(screen.queryByRole('button',{name:/介绍新东西/})).toBeNull();expect(screen.getByRole('button',{name:/记录日常/})).toBeTruthy();expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
 fireEvent.click(screen.getByRole('button',{name:'生成文案'}));expect(props.onGenerate).toHaveBeenLastCalledWith('');
});

it("生成失败时在提交按钮旁显示原因，用户可以直接再试", () => {
  const onGenerate = vi.fn();
  render(<CopyGenerationGuide scope="p:plan:retry" busy={false} error="创作目标核对未完成，请重新尝试" onGenerate={onGenerate} onCancel={vi.fn()} />);
  expect(screen.getByRole("alert").textContent).toContain("创作目标核对未完成");
  fireEvent.click(screen.getByRole("button", { name: "生成文案" }));
  expect(onGenerate).toHaveBeenCalledOnce();
});
