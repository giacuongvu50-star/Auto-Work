import { useState } from "react";
import type { PublishJob } from "@gravity/core";
import { CHANNEL_LABELS } from "@gravity/core";
import { Button } from "@/components/ui/button";

/** Submitted receipts can have no public link while under review. */
export default function ConfirmSubmittedDeletion({ job, onConfirmed }: { job: PublishJob; onConfirmed: (job: PublishJob) => void }) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const meta = job.payload.extension;
  if (!meta?.submittedAt || job.publishRecordId || !["reviewing", "unknown", "needs_action"].includes(meta.phase)) return null;
  async function confirm(retireTask: boolean) {
    if (!confirmed || busy || !meta) return;
    setBusy(true); setError("");
    try { onConfirmed(await window.gravity.publish.confirmSubmittedDeleted(job.id, meta.executionId, retireTask)); }
    catch (e) { setError(e instanceof Error ? e.message : "确认删除失败"); }
    finally { setBusy(false); }
  }
  return <div className="mt-2 space-y-2 rounded-md border border-border bg-muted/30 p-3 text-xs">
    <p>审核中的作品可能还没有公开链接。若已在平台删除，可在这里确认。</p>
    <label className="flex items-center gap-2"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)} />我已在{CHANNEL_LABELS[job.channel]}删除这条作品</label>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" disabled={!confirmed || busy} onClick={() => void confirm(false)}>删除，稍后重发</Button>
      <Button size="sm" variant="ghost" disabled={!confirmed || busy} onClick={() => void confirm(true)}>删除，不再发布</Button>
    </div>
    <p className="text-muted-foreground">这里只记录你的删除确认，不会删除平台内容，也不会立即重发。</p>
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </div>;
}
