// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import StatePanel, { type WbState } from "./StatePanel";

/**
 * 空壳档案 `{}` 不能把工作台打白屏。
 *
 * 2026-09-28 真机跑出来的:新账号选完「推广我的产品」,右侧面板读 `profile.id.slice(-8)`
 * 直接 TypeError,整页空白、没有任何提示 —— 用户只会以为应用坏了。
 * 空壳的来源有两处(服务端租户迁移种的 default 档案、本地选完轨道的占位),
 * 而 `{}` 是 **truthy** 的,所以 `profile && …` 挡不住它。
 */

const noop = vi.fn();
function renderPanel(profile: unknown) {
  const state = { line: "product", profile, diagnosis: null, strategy: null, providerName: "mock" } as unknown as WbState;
  return render(
    <StatePanel
      state={state}
      onPreset={noop}
      onUpdateProfile={noop}
      onConfirmStrategy={noop}
      onReset={noop}
      onNavigate={noop}
    />,
  );
}

afterEach(cleanup);

describe("StatePanel 的空壳档案", () => {
  it("profile 是 {} 时按「还没有档案」渲染,不崩", () => {
    expect(() => renderPanel({})).not.toThrow();
    expect(screen.getByText(/还没有档案/)).toBeTruthy();
  });

  it("只有 id / kind 没名字的空壳,同样按「还没有档案」处理", () => {
    renderPanel({ id: "prof_ghost", kind: "product" });
    expect(screen.getByText(/还没有档案/)).toBeTruthy();
  });

  it("真档案显示已填写的名称", () => {
    renderPanel({
      id: "prof_abcdefgh12345678",
      kind: "product",
      name: "钳多多",
      problem: "指甲钳难找",
      targetUsers: "",
      scenarios: "",
      differentiation: "",
      pricing: "",
      createdAt: 1,
      updatedAt: 1,
    });
    expect(screen.getByRole("button", { name: /创作方向.*还没确定/ })).toBeTruthy();
    expect(screen.getByText("钳多多")).toBeTruthy();
    expect(screen.queryByText(/还没有档案/)).toBeNull();
  });
});
