import { useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, ShieldAlert, X } from "lucide-react";
import { CHANNEL_LABELS, type MediaAccount } from "@gravity/core";

export interface AccountHealthIssue {
  account: MediaAccount;
  reason: string;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/** 识别已停用、连续失败或授权即将过期的已关联账号 */
export function findUnhealthyAccounts(
  accounts: MediaAccount[],
  now = Date.now(),
): AccountHealthIssue[] {
  const issues: AccountHealthIssue[] = [];
  for (const account of accounts) {
    if (account.linkedToProfile === false) continue;
    const expiresAt = (account as MediaAccount & { tokenExpiresAt?: number | null }).tokenExpiresAt;
    if (account.autoDisabled) {
      issues.push({ account, reason: "已自动停用，需重新扫码续签" });
    } else if ((account.consecutiveFailures ?? 0) >= 2) {
      issues.push({ account, reason: `连续失败 ${account.consecutiveFailures} 次，建议检查登录态` });
    } else if (typeof expiresAt === "number" && Number.isFinite(expiresAt) && expiresAt <= now + SEVEN_DAYS_MS) {
      issues.push({
        account,
        reason: expiresAt <= now ? "登录态/授权已过期，请重新连接" : "授权将在 7 天内到期，建议提前续签",
      });
    }
  }
  return issues;
}

export default function AccountHealthBanner({
  profileId,
  hidden,
  onOpenAccount,
}: {
  profileId?: string | null;
  hidden?: boolean;
  onOpenAccount: (accountId: string) => void;
}) {
  const [issues, setIssues] = useState<AccountHealthIssue[]>([]);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!profileId || !window.gravity?.accounts?.list) {
      setIssues([]);
      return;
    }
    let alive = true;
    const load = async () => {
      try {
        const list = (await window.gravity.accounts.list("profile")) as MediaAccount[];
        if (alive) setIssues(findUnhealthyAccounts(Array.isArray(list) ? list : []));
      } catch {
        // 静默容错，避免无账号或网络抖动干扰主流程
      }
    };
    void load();
    const offPublish = window.gravity.publish?.subscribe?.(() => void load());
    return () => {
      alive = false;
      offPublish?.();
    };
  }, [profileId]);

  if (hidden || issues.length === 0) return null;
  const sig = `${profileId}:${issues.map((i) => `${i.account.id}:${i.reason}`).join("|")}`;
  if (dismissedKey === sig) return null;

  const first = issues[0];
  const channelName = CHANNEL_LABELS[first.account.channel] ?? first.account.channel;

  return (
    <div
      role="status"
      data-testid="account-health-banner"
      className="mx-auto mt-3 flex max-w-[1180px] flex-wrap items-center gap-3 rounded-2xl border border-amber-300/80 bg-amber-50/95 px-4 py-2.5 text-xs text-amber-950 shadow-xs backdrop-blur-md dark:border-amber-500/40 dark:bg-amber-950/55 dark:text-amber-100"
    >
      {first.account.autoDisabled ? (
        <ShieldAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-300" />
      ) : (
        <AlertTriangle className="size-4 shrink-0 text-amber-600 dark:text-amber-300" />
      )}
      <div className="min-w-0 flex-1">
        <span className="font-semibold">
          {issues.length === 1
            ? `${channelName}账号「${first.account.displayName}」需要续签`
            : `有 ${issues.length} 个媒体账号登录态异常或需续签`}
        </span>
        <span className="ml-2 text-amber-800/85 dark:text-amber-200/85">
          {first.reason}
          {issues.length > 1 ? `（等 ${issues.length} 项）` : ""}
        </span>
      </div>
      <button
        type="button"
        onClick={() => onOpenAccount(first.account.id)}
        className="inline-flex items-center gap-1 rounded-full bg-amber-600 px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-amber-700"
      >
        去账号中心续签
        <ArrowRight className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label="暂时关闭账号提醒"
        onClick={() => setDismissedKey(sig)}
        className="rounded-md p-1 text-amber-800/70 hover:bg-amber-200/50 hover:text-amber-950 dark:text-amber-200/70 dark:hover:bg-amber-500/20"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
