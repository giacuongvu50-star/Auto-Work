interface CollectorWakeOptions {
  isOnline: () => boolean;
  openBrowsers: Array<() => Promise<void>>;
  timeoutMs?: number;
  intervalMs?: number;
  settleMs?: number;
}

/** Chrome 关闭时只在后台唤起一次，并等待已配对插件恢复原生消息连接。 */
export async function ensureCollectorOnline({
  isOnline,
  openBrowsers,
  timeoutMs = 15_000,
  intervalMs = 250,
  settleMs = 250,
}: CollectorWakeOptions): Promise<void> {
  if (isOnline()) return;
  let launched = false;
  for (const openBrowser of openBrowsers) {
    // 这个候选**没启动起来**也算它这一次不行,继续试下一个 —— 回退的意义就在这儿。
    // 路径存在性在上游 `resolveCollectionBrowserPaths` 已经滤过了,能走到这儿还失败的
    // 是权限 / 文件损坏 / macOS Gatekeeper 拦住这类,不该让整条回退链就此中断。
    try {
      await openBrowser();
    } catch {
      continue;
    }
    launched = true;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (isOnline()) {
        // READY 后能力声明还要经过一次本地消息往返，避免账号刷新抢在握手完成前执行。
        await new Promise((resolve) => setTimeout(resolve, settleMs));
        if (isOnline()) return;
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
  if (isOnline()) return;
  // 区分两件事:浏览器起来了但插件没连上,和浏览器压根没启动起来。后者说「已在后台启动
  // 浏览器」是假话,而这两种情况用户能做的处置也完全不同。
  throw new Error(
    launched
      ? "已在后台启动浏览器，但插件未连接。请确认 Chrome 或 Edge 已安装 Gravity 插件并完成首次配对"
      : "无法启动 Chrome 或 Edge，请确认浏览器可正常打开；自定义安装位置可通过 GRAVITY_COLLECTION_BROWSER_PATH 指定",
  );
}
