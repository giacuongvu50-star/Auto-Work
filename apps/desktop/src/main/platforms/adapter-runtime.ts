// 引力场 Gravity · 平台适配器运行时(评审 #177)
//
// core 端 PlatformAdapter 接口契约保持零 Electron / 零 Node 依赖;
// desktop 端这里 narrow `AdapterContext.context` 为 playwright-core 的 BrowserContext,
// 并提供模块级拟人化 helper(humanSleep + typeDelayMs)避免与 helper 函数同名冲突。

import type { AdapterContext } from "@gravity/core/platforms/adapter";
import type { BrowserContext } from "playwright-core";

export interface DesktopAdapterContext extends Omit<AdapterContext, "context"> {
  context: BrowserContext;
}

/**
 * 拟人化 sleep(min, max) — 随机区间内均匀分布。
 * 调用方在每个"动作"之间调一次(打开页面 / 输入字符 / 点按钮)。
 */
export async function humanSleep(minMs: number, maxMs: number): Promise<void> {
  const ms = minMs + Math.random() * Math.max(0, maxMs - minMs);
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * 拟人化输入间隔(ms) — 每次 page.keyboard.type 调用都会调一次,
 * 保持 40~120ms 区间的随机打字节奏(避免被反爬识别为机器)。
 */
export function typeDelayMs(): number {
  return 40 + Math.random() * 80;
}

export function makeDesktopContext(
  context: BrowserContext,
  userDataDir: string,
): DesktopAdapterContext {
  return {
    context,
    userDataDir,
  };
}