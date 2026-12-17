import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { settleCurrentDialog, subscribeGlobalDialog, type DialogRequest } from "@/lib/uiDialog";

/**
 * 全局非阻塞毛玻璃确认 / 提示弹窗宿主。
 * 挂在 AppShell 顶层，彻底取代会触发 Windows 焦点丢失且破坏暗色主题的原生 window.confirm / alert。
 */
export default function GlobalDialogHost({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  const [current, setCurrent] = useState<DialogRequest | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    return subscribeGlobalDialog((req) => {
      setCurrent(req);
      onOpenChange?.(Boolean(req));
    });
  }, [onOpenChange]);

  useEffect(() => {
    if (!current) return;
    const raf = requestAnimationFrame(() => confirmRef.current?.focus());
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        settleCurrentDialog(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [current]);

  if (!current) return null;

  const isDanger = current.tone === "danger";

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="global-dialog-title"
      aria-describedby="global-dialog-message"
      className="fixed inset-0 z-[150] flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          settleCurrentDialog(false);
        }
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-border bg-card/95 p-5 shadow-2xl backdrop-blur-xl">
        <div className="flex items-start gap-3">
          <div
            className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl ${
              isDanger
                ? "bg-destructive/12 text-destructive"
                : "bg-primary/12 text-primary"
            }`}
          >
            {isDanger ? <AlertTriangle className="size-4" /> : <Info className="size-4" />}
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <h2 id="global-dialog-title" className="text-sm font-semibold text-foreground">
              {current.title}
            </h2>
            <p
              id="global-dialog-message"
              className="whitespace-pre-line text-xs leading-relaxed text-muted-foreground"
            >
              {current.message}
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          {current.kind === "confirm" && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => settleCurrentDialog(false)}
            >
              {current.cancelLabel}
            </Button>
          )}
          <Button
            ref={confirmRef}
            type="button"
            size="sm"
            variant={isDanger ? "destructive" : "default"}
            onClick={() => settleCurrentDialog(true)}
          >
            {current.confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
