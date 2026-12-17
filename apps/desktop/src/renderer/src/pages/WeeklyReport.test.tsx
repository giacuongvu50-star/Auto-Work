// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import WeeklyReport from "./WeeklyReport";

afterEach(cleanup);
const review = {id:"current",weekStart:"2026-10-05",createdAt:1791244800000,summary:"以真实操作案例建立信任",findings:["具体案例获得了反馈"],nextWeekFocus:"继续回答用户问题",decisions:[{action:"increase",target:"案例内容",reason:"读者有明确提问",reviewAction:{route:"workshop",label:"去创作"}}]};
function setup(rows: unknown[]) {
  Object.assign(window, {gravity:{review:{list:vi.fn(async () => rows),generate:vi.fn(async () => ({ok:true}))}}});
  const navigate = vi.fn();
  render(<WeeklyReport onNavigate={navigate} />);
  return navigate;
}
it("切换历史周报后，正文与行动均来自所选周报", async () => {
  const navigate = setup([review,{...review,id:"older",weekStart:"2026-09-28",summary:"上一周的结论",decisions:[]}]);
  await screen.findByText(review.summary);
  fireEvent.click(screen.getByRole("button",{name:"查看下一周行动"}));
  fireEvent.click(screen.getByRole("button",{name:"去创作"}));
  expect(navigate).toHaveBeenCalledWith("workshop");
  fireEvent.change(screen.getByRole("combobox",{name:"历史周报"}),{target:{value:"older"}});
  expect(screen.getByText("上一周的结论")).toBeInTheDocument();
  expect(screen.queryByText(review.summary)).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"去创作"})).not.toBeInTheDocument();
});
it("旧周报缺少数组字段时仍可阅读，非法跳转不展示按钮", async () => {
  setup([{...review,findings:null,decisions:[{target:"案例",reason:"测试",reviewAction:{route:"invalid",label:"非法跳转"}}]}]);
  await screen.findByText(review.summary);
  fireEvent.click(screen.getByRole("button",{name:/值得继续的内容 证据/}));
  expect(screen.getByText("这份历史周报没有记录具体发现，可重新生成完整复盘。")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:/下一周行动 优先级/}));
  expect(screen.queryByRole("button",{name:"非法跳转"})).not.toBeInTheDocument();
});

it("从历史周报生成成功后自动显示新生成的报告", async () => {
  setup([review,{...review,id:"older",summary:"旧报告"}]);
  await screen.findByText(review.summary);
  fireEvent.change(screen.getByRole("combobox",{name:"历史周报"}),{target:{value:"older"}});
  vi.mocked(window.gravity.review.list).mockResolvedValue([{...review,id:"new",summary:"新报告"},review] as never);
  fireEvent.click(screen.getByRole("button",{name:"生成本周复盘"}));
  expect(await screen.findByText("新报告")).toBeInTheDocument();
  expect(screen.getByRole("combobox",{name:"历史周报"})).toHaveValue("new");
});

it("重点短句可读且不展示星号，风险与优先级标记保留不确定性", async()=>{
 const marked={...review,summary:"【本周判断】应优先**补齐作品指标**。\n【问题与可能原因】数据覆盖不足，原因**仍需验证**。\n【数据边界】缺失不等于零。",decisions:[{action:"adjust",target:"补齐采集",reason:"**先核对数据**再判断效果",priority:1}]};
 setup([marked]);
 const phrase=await screen.findByText("补齐作品指标");
 expect(phrase.tagName).toBe("STRONG");
 expect(phrase).toHaveClass("gravity-weekly-keyphrase");
 expect(screen.getByText("重点结论")).toBeVisible();
 expect(screen.getByText("需要关注")).toBeVisible();
 expect(screen.getByText("谨慎判断")).toBeVisible();
 expect(screen.getByText("仍需验证")).toBeVisible();
 fireEvent.click(screen.getByRole("button",{name:"查看下一周行动"}));
 expect(screen.getByText("优先执行")).toBeVisible();
 expect(screen.getByText("先核对数据").tagName).toBe("STRONG");
});

it("模型内嵌HTML保持纯文本，不作为可执行页面内容",async()=>{
 setup([{...review,summary:'**<img src=x onerror=alert(1)>**'}]);
 const phrase=await screen.findByText('<img src=x onerror=alert(1)>');
 expect(phrase.querySelector("img")).toBeNull();
});
