// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import WorkshopTaskSelect from "./WorkshopTaskSelect";
import type { PlanTask } from "@gravity/core";
const tasks = ["小程序开发费用", "部署到服务器"].map((topic, index) => ({id:String(index),topic,channel:"xiaohongshu",format:"note",status:"review",date:"2026-10-07"})) as PlanTask[];
afterEach(cleanup);
it("搜索任务主题后回车选择，只返回匹配任务", () => {
  const change = vi.fn();
  render(<WorkshopTaskSelect tasks={tasks} value="0" onChange={change}/>);
  const trigger = screen.getByRole("combobox", {name:"选择任务"});
  fireEvent.click(trigger);
  const search = screen.getByRole("combobox", {name:"搜索任务"});
  expect(search).toHaveFocus();
  fireEvent.change(search, {target:{value:"服务器"}});
  expect(screen.getAllByRole("option")).toHaveLength(1);
  fireEvent.keyDown(search, {key:"Enter"});
  expect(change).toHaveBeenCalledWith("1");
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});
it("方向键选下一条；无结果可清除搜索，Escape 返回触发器", () => {
  const change = vi.fn();
  render(<WorkshopTaskSelect tasks={tasks} value="0" onChange={change}/>);
  const trigger = screen.getByRole("combobox", {name:"选择任务"});
  fireEvent.keyDown(trigger, {key:"ArrowDown"});
  let search = screen.getByRole("combobox", {name:"搜索任务"});
  fireEvent.keyDown(search, {key:"ArrowDown"}); fireEvent.keyDown(search, {key:"Enter"});
  expect(change).toHaveBeenCalledWith("1");
  fireEvent.click(trigger); search = screen.getByRole("combobox", {name:"搜索任务"});
  fireEvent.change(search, {target:{value:"无匹配词"}});
  expect(screen.getByRole("status")).toHaveTextContent("没有匹配的任务");
  fireEvent.keyDown(search, {key:"Escape"});
  expect(trigger).toHaveFocus();
});
