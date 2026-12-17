export interface DialogRequest {
  id: number;
  kind: "confirm" | "alert";
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  tone: "danger" | "default";
  resolve: (accepted: boolean) => void;
}

type DialogListener = (current: DialogRequest | null) => void;

let nextDialogId = 1;
const queue: DialogRequest[] = [];
const listeners = new Set<DialogListener>();

function emitCurrent() {
  const current = queue[0] ?? null;
  for (const listener of listeners) {
    listener(current);
  }
}

export function subscribeGlobalDialog(listener: DialogListener): () => void {
  listeners.add(listener);
  listener(queue[0] ?? null);
  return () => {
    listeners.delete(listener);
  };
}

export function settleCurrentDialog(accepted: boolean): void {
  const current = queue.shift();
  if (!current) return;
  emitCurrent();
  current.resolve(accepted);
}

/**
 * 非阻塞桌面端确认弹窗：
 * - 运行在完整 AppShell（挂载了 GlobalDialogHost）时，展示毛玻璃自定义确认弹窗，
 *   避免 Electron 在 Windows 上调用原生 window.confirm 触发输入框失焦 Bug。
 * - 在独立单测环境（未挂载 GlobalDialogHost）时，自动回退到 window.confirm，保证既有单测兼容。
 */
export function confirmDialog(
  message: string,
  options: {
    title?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    tone?: "danger" | "default";
  } = {},
): Promise<boolean> {
  if (listeners.size === 0) {
    return Promise.resolve(typeof window !== "undefined" ? window.confirm(message) : false);
  }
  const looksDanger = /删除|清空|永久|不可撤销|不可恢复|归档|失效|放弃|忘记/.test(message);
  return new Promise<boolean>((resolve) => {
    queue.push({
      id: nextDialogId++,
      kind: "confirm",
      title: options.title ?? (looksDanger ? "请确认操作" : "确认继续"),
      message,
      confirmLabel: options.confirmLabel ?? (looksDanger ? "确认" : "继续"),
      cancelLabel: options.cancelLabel ?? "取消",
      tone: options.tone ?? (looksDanger ? "danger" : "default"),
      resolve,
    });
    if (queue.length === 1) emitCurrent();
  });
}

/**
 * 非阻塞桌面端提示弹窗：替代阻塞渲染线程与导致 Windows 失焦的 window.alert。
 */
export function alertDialog(
  message: string,
  options: { title?: string; confirmLabel?: string } = {},
): Promise<void> {
  if (listeners.size === 0) {
    if (typeof window !== "undefined") window.alert(message);
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    queue.push({
      id: nextDialogId++,
      kind: "alert",
      title: options.title ?? "提示",
      message,
      confirmLabel: options.confirmLabel ?? "知道了",
      cancelLabel: "",
      tone: "default",
      resolve: () => resolve(),
    });
    if (queue.length === 1) emitCurrent();
  });
}
