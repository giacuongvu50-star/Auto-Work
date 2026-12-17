import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface EmptyStateAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  icon?: ReactNode;
}

export interface EmptyStateCardProps {
  icon: ReactNode;
  eyebrow?: string;
  title: string;
  description: string;
  hints?: string[];
  primaryAction?: EmptyStateAction;
  secondaryAction?: EmptyStateAction;
  compact?: boolean;
  className?: string;
}

export function EmptyStateCard({
  icon,
  eyebrow,
  title,
  description,
  hints,
  primaryAction,
  secondaryAction,
  compact = false,
  className,
}: EmptyStateCardProps) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-2xl border border-indigo-200/70 bg-white/75 text-center shadow-[0_12px_32px_-16px_rgba(79,70,229,0.16)] backdrop-blur-md",
        "dark:border-indigo-400/20 dark:bg-slate-900/60 dark:shadow-[0_14px_36px_-18px_rgba(0,0,0,0.55)]",
        compact ? "px-6 py-8" : "px-8 py-12",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(ellipse_at_top,rgba(102,81,221,0.12),transparent_72%)] dark:bg-[radial-gradient(ellipse_at_top,rgba(129,140,248,0.16),transparent_72%)]"
      />
      <div className="relative mx-auto flex max-w-lg flex-col items-center">
        <div
          className={cn(
            "flex items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500/15 via-violet-500/10 to-sky-500/10 text-indigo-600 ring-1 ring-indigo-500/20",
            "dark:from-indigo-400/20 dark:via-violet-400/15 dark:to-sky-400/10 dark:text-indigo-300 dark:ring-indigo-300/25",
            compact ? "mb-3.5 size-11" : "mb-4 size-12",
          )}
        >
          {icon}
        </div>
        {eyebrow && (
          <span className="mb-1.5 text-[11px] font-semibold tracking-[0.14em] uppercase text-indigo-600/80 dark:text-indigo-300/85">
            {eyebrow}
          </span>
        )}
        <h3 className={cn("font-semibold tracking-tight text-foreground", compact ? "text-base" : "text-lg")}>
          {title}
        </h3>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {description}
        </p>
        {hints && hints.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {hints.map((hint, idx) => (
              <span
                key={hint}
                className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200/70 bg-indigo-50/70 px-3 py-1 text-xs text-slate-600 dark:border-indigo-400/20 dark:bg-indigo-950/45 dark:text-slate-300"
              >
                <span className="flex size-4 items-center justify-center rounded-full bg-indigo-600/15 text-[10px] font-bold text-indigo-600 dark:bg-indigo-400/25 dark:text-indigo-200">
                  {idx + 1}
                </span>
                {hint}
              </span>
            ))}
          </div>
        )}
        {(primaryAction || secondaryAction) && (
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            {primaryAction && (
              <Button
                type="button"
                disabled={primaryAction.disabled}
                onClick={primaryAction.onClick}
              >
                {primaryAction.icon}
                {primaryAction.label}
              </Button>
            )}
            {secondaryAction && (
              <Button
                type="button"
                variant="outline"
                disabled={secondaryAction.disabled}
                onClick={secondaryAction.onClick}
              >
                {secondaryAction.icon}
                {secondaryAction.label}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
