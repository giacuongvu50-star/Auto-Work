import { useEffect, useState } from "react";

interface WindowControlsProps {
  /** 独立悬浮态（用于登录页、新手引导或全屏画布等隐藏主顶栏的界面） */
  floating?: boolean;
}

export default function WindowControls({ floating = false }: WindowControlsProps) {
  const controls = typeof window !== "undefined" ? window.gravity?.windowControls : undefined;
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!controls?.enabled) return;
    let active = true;
    void controls.isMaximized().then((value) => {
      if (active) setMaximized(Boolean(value));
    }).catch(() => {});
    const off = controls.onMaximizedChange((value) => {
      if (active) setMaximized(value);
    });
    return () => {
      active = false;
      off?.();
    };
  }, [controls]);

  if (!controls?.enabled) return null;

  return (
    <div
      className={floating ? "gravity-window-controls is-floating" : "gravity-window-controls"}
      role="group"
      aria-label="窗口控制"
    >
      <button
        type="button"
        className="gravity-win-btn is-minimize"
        aria-label="最小化"
        title="最小化"
        onClick={() => controls.minimize()}
      >
        <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">
          <path d="M3 7h8" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
        </svg>
      </button>
      <button
        type="button"
        className="gravity-win-btn is-maximize"
        aria-label={maximized ? "还原窗口" : "最大化"}
        title={maximized ? "还原窗口" : "最大化"}
        onClick={() => controls.toggleMaximize()}
      >
        {maximized ? (
          <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">
            <rect x="2.75" y="4.5" width="6.75" height="6.75" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M5 4.5V3.6A1.35 1.35 0 0 1 6.35 2.25h4.05A1.35 1.35 0 0 1 11.75 3.6v4.05A1.35 1.35 0 0 1 10.4 9H9.5" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
          </svg>
        ) : (
          <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">
            <rect x="2.75" y="2.75" width="8.5" height="8.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.55" />
          </svg>
        )}
      </button>
      <button
        type="button"
        className="gravity-win-btn is-close"
        aria-label="关闭窗口"
        title="关闭"
        onClick={() => controls.close()}
      >
        <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">
          <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
