// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { MediaAccount } from "@gravity/core";
import AccountHealthBanner, { findUnhealthyAccounts } from "./AccountHealthBanner";

afterEach(cleanup);

const baseAccount = (overrides: Partial<MediaAccount> = {}): MediaAccount =>
  ({
    id: "acc_1",
    profileId: "p1",
    channel: "xiaohongshu",
    displayName: "钳多多官方号",
    profileUrl: null,
    consecutiveFailures: 0,
    autoDisabled: false,
    linkedToProfile: true,
    createdAt: 0,
    ...overrides,
  }) as MediaAccount;

describe("AccountHealthBanner", () => {
  it("detects autoDisabled, consecutiveFailures >= 2, and expiring tokens", () => {
    const now = 1_700_000_000_000;
    const issues = findUnhealthyAccounts(
      [
        baseAccount({ id: "ok" }),
        baseAccount({ id: "disabled", autoDisabled: true }),
        baseAccount({ id: "failing", consecutiveFailures: 2 }),
        { ...baseAccount({ id: "expiring" }), tokenExpiresAt: now + 2 * 24 * 3600 * 1000 } as MediaAccount,
        baseAccount({ id: "unlinked", autoDisabled: true, linkedToProfile: false }),
      ],
      now,
    );
    expect(issues.map((i) => i.account.id)).toEqual(["disabled", "failing", "expiring"]);
  });

  it("renders renewal CTA and jumps to the affected account", async () => {
    const onOpenAccount = vi.fn();
    Object.defineProperty(window, "gravity", {
      configurable: true,
      value: {
        accounts: {
          list: vi.fn().mockResolvedValue([baseAccount({ id: "acc_bad", autoDisabled: true, displayName: "测试小红书" })]),
        },
        publish: { subscribe: () => () => {} },
      },
    });
    render(<AccountHealthBanner profileId="p1" onOpenAccount={onOpenAccount} />);
    expect(await screen.findByText(/测试小红书/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /去账号中心续签/ }));
    expect(onOpenAccount).toHaveBeenCalledWith("acc_bad");
  });
});
