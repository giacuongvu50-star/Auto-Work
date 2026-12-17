import { expect, it } from "vitest";
import type { Asset } from "../../types";
import { isTaskMedia } from "./task-media";

const own = { taskId: "t", kind: "generated", type: "image", filePath: "/own.png", tags: [] } as unknown as Asset;
it("accepts only usable media generated for the exact task and channel", () => {
  expect(isTaskMedia(own, "t", "douyin")).toBe(true);
  for (const patch of [{ taskId: "other" }, { taskId: undefined }, { kind: "real" }, { channel: "bilibili" }, { source: "reference" }, { deletedAt: 1 }, { filePath: undefined }, { tags: ["placeholder"] }]) {
    expect(isTaskMedia({ ...own, ...patch } as Asset, "t", "douyin")).toBe(false);
  }
});
