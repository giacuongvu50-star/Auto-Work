// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { Asset, ContentVariant } from "@gravity/core";
import { useArticleImages } from "./useArticleImages";
import { remapMaterialImages } from "./materialImageBindings";

afterEach(cleanup);
const image = { id: "image", title: "Photo", type: "screenshot", filePath: "/photo.png", tags: [] } as unknown as Asset;
const variant = { id: "v", title: "Title", body: "Before.\n[素材：步骤图]", hashtags: [] } as ContentVariant;

it("retains local images when editing prose and isolates a different variant", () => {
  const hook = renderHook(({ value }) => useArticleImages(value), { initialProps: { value: variant } });
  act(() => hook.result.current[1]([image]));
  hook.rerender({ value: { ...variant, body: "Changed prose.\n[素材：步骤图]" } });
  expect(hook.result.current[0]).toEqual([image]);
  hook.rerender({ value: { ...variant, id: "other" } });
  expect(hook.result.current[0].filter(Boolean)).toEqual([]);
});

it("reorders surviving slots, leaves new slots empty and removes deleted bindings", () => {
  const before = "[素材：A]\n[素材：B]";
  expect(remapMaterialImages(before, "New text\n[素材：B]\n[素材：C]\n[素材：A]", ["a", "b"])).toEqual(["b", undefined, "a"]);
  expect(remapMaterialImages(before, "[素材：B]", ["a", "b"])).toEqual(["b"]);
  expect(remapMaterialImages(before, "No slots.", ["a", "b"])).toEqual([]);
  expect(remapMaterialImages("[素材：A][素材：A]", "New text[素材：A][素材：A]", ["a", "b"])).toEqual(["a", "b"]);
  expect(remapMaterialImages("[素材：A][素材：A]", "[素材：A]", ["a", "b"])).toEqual([undefined]);
});

it("a late asset load restores images against the edited body without losing selection", async () => {
  let resolve!: (assets: Asset[]) => void;
  const list = vi.fn(() => new Promise<Asset[]>(done => { resolve = done; }));
  Object.defineProperty(window, "gravity", { configurable: true, value: { assets: { list } } });
  const saved = { ...variant, materialImages: { body: variant.body, assetIds: [image.id] } };
  const hook = renderHook(({ value }) => useArticleImages(value), { initialProps: { value: saved } });
  hook.rerender({ value: { ...saved, body: "Edited while loading.\n[素材：步骤图]" } });
  await act(async () => resolve([image]));
  await waitFor(() => expect(hook.result.current[0]).toEqual([image]));
  expect(list).toHaveBeenCalledTimes(1);
});

it("a manual selection wins over an earlier pending asset read", async () => {
  let resolve!: (assets: Asset[]) => void;
  Object.defineProperty(window, "gravity", { configurable: true, value: { assets: { list: () => new Promise<Asset[]>(done => { resolve = done; }) } } });
  const hook = renderHook(() => useArticleImages({ ...variant, materialImages: { body: variant.body, assetIds: ["old"] } }));
  act(() => hook.result.current[1]([image]));
  await act(async () => resolve([{ ...image, id: "old" }]));
  expect(hook.result.current[0]).toEqual([image]);
});
