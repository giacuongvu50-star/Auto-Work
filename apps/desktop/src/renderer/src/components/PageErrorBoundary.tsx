import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, Check, Copy, Home, RotateCcw } from "lucide-react";

interface PageErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string | number | null;
  scopeLabel?: string;
  onGoHome?: () => void;
  homeLabel?: string;
}

interface PageErrorBoundaryState {
  error: Error | null;
  copied: boolean;
}

/**
 * 页面与画布级错误边界：隔离单个视图渲染异常，防止局部错误拖垮整个客户端白屏。
 */
export class PageErrorBoundary extends Component<PageErrorBoundaryProps, PageErrorBoundaryState> {
  state: PageErrorBoundaryState = { error: null, copied: false };

  static getDerivedStateFromError(error: Error): Partial<PageErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[PageErrorBoundary:${this.props.scopeLabel ?? "view"}]`, error, info.componentStack);
  }

  componentDidUpdate(prevProps: PageErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null, copied: false });
    }
  }

  private missingModule() {
    return /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk .+ failed/i.test(this.state.error?.message ?? "");
  }

  private handleRetry = () => {
    if (this.missingModule()) {
      window.location.reload();
      return;
    }
    this.setState({ error: null, copied: false });
  };

  private handleCopy = async () => {
    const err = this.state.error;
    if (!err) return;
    const text = `[${this.props.scopeLabel ?? "Gravity"}] ${err.name}: ${err.message}\n${err.stack ?? ""}`.trim();
    try {
      await navigator.clipboard?.writeText(text);
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 2000);
    } catch {
      // 剪贴板不可用时静默忽略
    }
  };

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    const scope = this.props.scopeLabel ?? "当前页面";
    const msg = this.state.error.message || "发生了意外的界面渲染错误";
    return (
      <div
        role="alert"
        className="flex h-full min-h-[320px] w-full flex-1 items-center justify-center p-6"
      >
        <div className="w-full max-w-md rounded-2xl border border-border bg-card/90 p-6 shadow-lg backdrop-blur-md">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-300">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-foreground">{scope}暂时遇到异常</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {this.missingModule() ? "页面资源已更新或缺失。请先保存其他页面的修改，再刷新整个客户端。若仍无法打开，请从托盘退出后重新启动。" : "你可以重新加载该视图，或返回上级页面继续操作。"}
              </p>
            </div>
          </div>
          <pre className="mt-3 max-h-28 overflow-auto rounded-lg border border-border/80 bg-muted/40 p-2.5 font-mono text-[11px] leading-relaxed text-muted-foreground whitespace-pre-wrap break-all">
            {msg}
          </pre>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground shadow-xs hover:opacity-90"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {this.missingModule() ? "刷新客户端" : "重新加载"}
            </button>
            {this.props.onGoHome && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ error: null, copied: false });
                  this.props.onGoHome?.();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-foreground hover:bg-muted"
              >
                <Home className="h-3.5 w-3.5" />
                {this.props.homeLabel ?? "返回工作台"}
              </button>
            )}
            <button
              type="button"
              onClick={() => void this.handleCopy()}
              className="ml-auto inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {this.state.copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {this.state.copied ? "已复制" : "复制报错"}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
