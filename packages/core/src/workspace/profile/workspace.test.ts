import { expect, it } from "vitest";
import { initialWorkspace, recoveryLine } from "./workspace";
import { hasRealProfile } from "./profile-guard";

it.each(["personal", "product"] as const)("%s 工作空间有稳定归属，但占位名称不会解锁真实档案流程", line => {
  const draft = initialWorkspace({ line, requestId: "request-123" }, 100);
  expect(draft.session.profileId).toBe(draft.profile.id);
  expect(draft.greeting.sessionId).toBe(draft.session.id);
  expect(hasRealProfile(draft.profile)).toBe(false);
  expect(hasRealProfile({ ...draft.profile, name: "已经改过名" })).toBe(false);
  expect(initialWorkspace({ line, requestId: "request-123" }, 200).profile.id).toBe(draft.profile.id);
});
it("旧档案继续按名称识别，恢复类型只依据确定的历史开场类型", () => {
  const { setupStatus, ...profile } = initialWorkspace({ line: "personal", requestId: "request-123" }, 1).profile;
  expect(hasRealProfile(profile)).toBe(true);
  expect(recoveryLine("从零起一个号")).toBe("personal");
  expect(recoveryLine("推广我的产品")).toBe("product");
  expect(recoveryLine("一次其他聊天")).toBeNull();
});
