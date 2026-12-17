/**
 * 等一个 DOM 条件成立 —— **事件驱动,不是轮询**。
 *
 * 为什么非得这样:轮询靠 `setTimeout`,而页面**被隐藏**时(非活跃标签、最小化窗口)浏览器会把
 * 定时器节流 —— 隐藏满 5 分钟后降到约每分钟一次(2026-09-24 核实)。发布链路里「等按钮从灰变亮」
 * 原本是 250ms 轮询 + 20 秒预算,在后台标签里根本跑不完,表现是「按钮一直是灰的,已停止」,
 * 而它其实早亮了。**那是能不能成功的问题,不是体验问题。**
 *
 * `MutationObserver` 回调走微任务,**不受定时器节流**;超时仍然用 `setTimeout`(到点了总得收工)。
 * 这也是「无人值守时可以用非活跃标签 / 后台窗口」能成立的前提(见 docs/41 §3.6)。
 */
export function waitForDom<T>(
  check: () => T | null | undefined | false,
  options: { timeoutMs: number; root?: Node; what: string; pollMs?: number },
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let observer: MutationObserver | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let settled = false;
    const done = () => {
      settled = true;
      observer?.disconnect();
      if (timer) clearTimeout(timer);
      if (poll) clearInterval(poll);
    };
    // 检查本身抛错就**立刻**拒掉:那说明选择器/页面结构出了问题,不该让人等到超时才看到
    // 一句「超时」—— 超时的报错会把排查方向带偏
    const run = () => {
      if (settled) return;
      try {
        const value = check();
        if (value) { done(); resolve(value); }
      } catch (error) {
        done();
        reject(error);
      }
    };

    run();
    if (settled) return;
    observer = new MutationObserver(run);
    observer.observe(options.root ?? document, {
      childList: true, subtree: true, attributes: true, characterData: true,
    });
    // **兜底轮询**:观察者只在 DOM 变化时醒,而有些条件的变化**不伴随 DOM 变更**
    // (几何/可见性判定、`Date.now()` 相关的判据等);另外它也让这段逻辑在假定时器的测试里
    // 仍然可驱动。它**不是主路径** —— 后台标签里定时器被节流,那时靠的是观察者。
    poll = setInterval(run, options.pollMs ?? 250);
    timer = setTimeout(() => { done(); reject(new Error(options.what)); }, options.timeoutMs);
  });
}
