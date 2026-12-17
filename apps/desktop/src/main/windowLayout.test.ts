import { expect, it } from "vitest";
import { nativeViewBounds, windowSize, workspaceZoom } from "./windowLayout";

it.each([
  [1024, 640, 0.85],
  [1280, 720, 0.9],
  [1570, 839, 1],
  [1920, 1080, 1],
])("scales the workspace for %i × %i usable display units", (w, h, expected) => {
  expect(workspaceZoom(w, h)).toBe(expected);
});

it.each([1, 1.25, 1.5, 2])("respects the usable area at %f OS scaling", scale => {
  const area = { width: Math.floor(1920 / scale), height: Math.floor(1080 / scale) - 40 };
  const size = windowSize(area);
  expect(size.width).toBeLessThanOrEqual(area.width);
  expect(size.height).toBeLessThanOrEqual(area.height);
  expect(size.minWidth).toBeLessThanOrEqual(size.width);
  expect(size.minHeight).toBeLessThanOrEqual(size.height);
});

it("rounds the two edges of the embedded viewport independently", () => {
  const bounds = nativeViewBounds({ x: 125, y: 61.2, width: 951, height: 480 }, 0.9);
  expect(bounds).toEqual({ x: 113, y: 55, width: 855, height: 432 });
});
