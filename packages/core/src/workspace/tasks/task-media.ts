import type { Asset, Channel } from "../../types";

export function requiresTaskMedia(channel: Channel): boolean {
  return channel === "bilibili" || channel === "douyin";
}

/** Generated delivery assets are dedicated to their originating task. */
export function isTaskMedia(asset: Asset, taskId: string, channel: Channel): boolean {
  return !!taskId && asset.taskId === taskId && asset.kind === "generated"
    && (!asset.channel || asset.channel === channel) && asset.source !== "reference"
    && !asset.tags?.includes("preview") && !asset.deletedAt && !!asset.filePath && !asset.tags?.includes("placeholder");
}
