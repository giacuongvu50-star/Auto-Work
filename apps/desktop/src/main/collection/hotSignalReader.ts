import type { HotSignalPlatform, HotSignalResult } from "@gravity/core";

/**
 * 选题流程与插件收集器之间的轻量门面。
 *
 * 单独放在这里而不是从 collection/index 导出：`topicDiscovery` 会被 IPC 测试直接加载，
 * 而 collection/index 会拉起 Electron、发布调度器等重依赖。这里只保存一个函数引用，
 * 由 `registerCollectionIpc()` 在启动时注入。
 */
type HotSignalReader = (platform: HotSignalPlatform, expectedAccountId?: string, accountName?: string, query?: string) => Promise<HotSignalResult>;

let reader: HotSignalReader | null = null;

export function setHotSignalReader(next: HotSignalReader | null): void {
  reader = next;
}

export async function readHotSignalsViaExtension(platform: HotSignalPlatform, expectedAccountId?: string, accountName?: string, query?: string): Promise<HotSignalResult> {
  if (!reader) throw new Error("热点读取尚未就绪，请重启 Gravity");
  return reader(platform, expectedAccountId, accountName, query);
}
