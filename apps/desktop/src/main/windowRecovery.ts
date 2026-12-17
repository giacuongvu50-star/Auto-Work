import { dialog, type BrowserWindow } from 'electron';

/** Recovery reloads only the renderer; durable jobs stay owned by the main process. */
export function installWindowRecovery(win: BrowserWindow, load: () => Promise<unknown>) {
  let prompting = false;
  let disposed = false;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const clear = () => { if (watchdog) clearTimeout(watchdog); watchdog = undefined; };
  const show = () => { if (!disposed && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); } };
  const recover = async () => {
    if (disposed || prompting || win.isDestroyed()) return;
    clear(); prompting = true; show();
    try {
      const answer = await dialog.showMessageBox(win, {
        type: 'warning', title: 'Gravity 页面需要恢复',
        message: '工作台未能正常显示',
        detail: '已保存的草稿和任务记录仍保留。重新加载只恢复页面，不会重新提交生成或投稿；后台已发出的请求可能仍在执行。',
        buttons: ['重新加载页面', '暂不处理'], defaultId: 0, cancelId: 1,
      });
      prompting = false;
      if (!disposed && answer.response === 0) start();
    } catch { prompting = false; }
  };
  const start = () => {
    if (disposed) return;
    clear(); watchdog = setTimeout(() => void recover(), 20_000);
    void load().catch(() => void recover());
  };
  win.on('ready-to-show', show);
  win.webContents.on('did-finish-load', () => { clear(); show(); });
  win.webContents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
    if (mainFrame && code !== -3) void recover();
  });
  win.webContents.on('render-process-gone', () => void recover());
  win.on('unresponsive', () => void recover());
  win.on('closed', () => { disposed = true; clear(); });
  start();
}
