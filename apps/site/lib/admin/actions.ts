"use server";

import { audited, consoleActor } from "./audit";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  retryFailedOutboxBatch,
  retryOutboxRow,
  setPlanOverride,
  setUserPlan,
  triggerMonthlyClose,
} from "@/lib/admin/mutations";
import { requireAdminSession, requireRecentAdminSession } from "@/lib/admin/session";
import { actionReturnTo, actionResultUrl } from "./returnTo";
import { previewDedupe, previewPolicy, readDedupeInput, readPolicyInput, executeDedupePreview, executePolicyPreview, type PreviewResult } from "./operationPreview";
import { ACTIVE_FIELD } from "@/lib/billing/entitlements";
import {
  pauseRelease,
  publishRelease,
  rollbackRelease,
} from "@/lib/updates/repo";

/**
 * 控制台写操作的 Server Action 层:鉴权(cookie 会话)→ 调 mutations → 失效缓存 → 带结果码跳回。
 *
 * 结果通过 `?ok=` / `?error=` 传回页面(与官网内容表单的 `?saved=` / `?error=` 同一套做法),
 * 页面负责把码翻成中文提示。Server Function 可被直接 POST 调用,所以每个 action 都自带鉴权。
 */

/** 改用户 plan(/admin/users/[id] 的表单) */
export async function changeUserPlanAction(formData: FormData): Promise<void> {
  const back = actionReturnTo(formData, `/admin/users/${encodeURIComponent(String(formData.get("userId") ?? ""))}`);
  await requireRecentAdminSession(back);
  const userId = String(formData.get("userId") ?? "").trim();
  const plan = String(formData.get("plan") ?? "").trim();

  if (!userId) redirect("/admin/users?error=user");

  const result = await audited(consoleActor(),"user.plan",userId,()=>setUserPlan(userId, plan));
  const base = `/admin/users/${encodeURIComponent(userId)}`;

  revalidatePath(base);
  revalidatePath("/admin/users");
  revalidatePath("/admin/dashboard");
  redirect(actionResultUrl(back, result.ok ? {ok:"plan"} : {error:"plan"}, formData));
}

/**
 * 改档位权益(`/admin/plans` 的表单)。
 *
 * **`value` 留空 = 撤销覆写、回到代码 seed 值** —— 不能把「空」当成 0,那是两个完全
 * 不同的意思(0 表示「一个都不许建」)。
 */
export async function setPlanEntitlementAction(formData: FormData): Promise<void> {
  await requireRecentAdminSession(actionReturnTo(formData, "/admin/plans"));
  const planId = String(formData.get("planId") ?? "").trim();
  const field = String(formData.get("field") ?? "").trim();
  const raw = String(formData.get("value") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim();

  const back = actionReturnTo(formData, `/admin/plans?plan=${encodeURIComponent(planId)}`);
  if (!planId || !field) redirect("/admin/plans?error=input");

  let value: number | null = null;
  if (raw !== "") {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0) redirect(actionResultUrl(back,{error:"value"},formData));
    value = n;
  }

  const result = await audited(consoleActor(),"plan.entitlement",planId,()=>setPlanOverride({ planId, field, value, reason }));
  revalidatePath("/admin/plans");
  redirect(actionResultUrl(back,result.ok?{ok:"saved"}:{error:result.code},formData));
}

/**
 * 上架 / 下架一个档位(`/admin/plans` 的行内按钮)。
 *
 * 与改权益同一套机制(追加式覆写 + 可恢复默认),所以下架不再是「改代码再发版」;
 * 代码里的 `PLANS_SEED.active` 仍是**基线**,后台改的是覆盖它的那一层。
 */
export async function togglePlanActiveAction(formData: FormData): Promise<void> {
  await requireRecentAdminSession(actionReturnTo(formData, "/admin/plans"));
  const planId = String(formData.get("planId") ?? "").trim();
  const next = String(formData.get("active") ?? "") === "true";
  if (!planId) redirect("/admin/plans?error=input");

  const back = actionReturnTo(formData, `/admin/plans?plan=${encodeURIComponent(planId)}`);
  const result = await audited(consoleActor(),"plan.active",planId,()=>setPlanOverride({ planId, field: ACTIVE_FIELD, value: next }));
  revalidatePath("/admin/plans");
  redirect(actionResultUrl(back,result.ok?{ok:"toggled"}:{error:result.code},formData));
}

/** 手动重试某条 outbox(/admin/alerts 的行内按钮) */
export async function retryOutboxAction(formData: FormData): Promise<void> {
  await requireRecentAdminSession(actionReturnTo(formData,"/admin/alerts"));
  const id = String(formData.get("id") ?? "").trim();
  const status = String(formData.get("status") ?? "pending");
  const back = actionReturnTo(formData, `/admin/alerts?status=${encodeURIComponent(status)}`);

  if (!id) redirect(actionResultUrl(back,{error:"missing"},formData));

  // 失败原因用 mutation 给的稳定 code(missing / sent),不透传文案
  const result = await audited(consoleActor(),"alert.retry",id,()=>retryOutboxRow(id));
  revalidatePath("/admin/alerts");
  redirect(actionResultUrl(back,result.ok?{ok:"retry"}:{error:result.code},formData));
}

/** 批量重试停止重试且符合幂等窗口的投递失败告警（最多 50 条） */
export async function retryFailedOutboxBatchAction(formData: FormData): Promise<void> {
  const back = actionReturnTo(formData, "/admin/alerts?status=failed_permanent&category=delivery");
  await requireRecentAdminSession(back);
  const result = await audited(consoleActor(), "alert.retry_batch", "failed_permanent", () =>
    retryFailedOutboxBatch(50),
  );
  revalidatePath("/admin/alerts");
  revalidatePath("/admin/dashboard");
  redirect(actionResultUrl(back, { ok: "retry_batch", summary: String(result.retried) }, formData));
}

/** 清 dedupeKey(/admin/alerts 的表单) */
export async function previewDedupeAction(formData:FormData):Promise<PreviewResult> {
  const session=await requireAdminSession(actionReturnTo(formData,"/admin/alerts"));
  const target=readDedupeInput(formData);
  if(!target)return {ok:false,error:"缺少用户、模板或去重键，请刷新队列。"};
  return previewDedupe(target,session.id);
}
export async function previewUpdatePolicyAction(formData:FormData):Promise<PreviewResult> {
  const session=await requireAdminSession(actionReturnTo(formData,"/admin/releases#update-policy"));
  const target=readPolicyInput(formData);
  if(!target)return {ok:false,error:"最低版本须为完整版本号，提示文案最多 1000 字，请核对输入。"};
  return previewPolicy(target,session.id);
}
export async function clearDedupeAction(formData:FormData):Promise<void> {
  const back=actionReturnTo(formData,"/admin/alerts");
  const session=await requireRecentAdminSession(back),target=readDedupeInput(formData);
  if(!target)redirect(actionResultUrl(back,{error:"dedupe_missing"},formData));
  const result=await audited(consoleActor(),"alert.clear_dedupe",target.tenantId,()=>executeDedupePreview(target,String(formData.get("previewToken")??""),session.id)).catch(()=>({ok:false as const}));
  revalidatePath("/admin/alerts");
  redirect(actionResultUrl(back,result.ok?{ok:"dedupe",cleared:String(result.cleared)}:{error:"preview"},formData));
}

/** 下发某个版本(/admin/releases) */
export async function publishReleaseAction(formData: FormData): Promise<void> {
  await requireRecentAdminSession(actionReturnTo(formData,"/admin/releases"));
  const version = String(formData.get("version") ?? "").trim();
  if (!version) redirect("/admin/releases?error=missing");

  const result = await audited(consoleActor(),"release.publish",version,()=>publishRelease(version, consoleActor()));
  revalidatePath("/admin/releases");
  redirect(actionResultUrl(actionReturnTo(formData,"/admin/releases"),result.ok?{ok:"published"}:{error:result.code},formData));
}

/** 暂停某个版本(/admin/releases) */
export async function pauseReleaseAction(formData: FormData): Promise<void> {
  await requireRecentAdminSession(actionReturnTo(formData,"/admin/releases"));
  const version = String(formData.get("version") ?? "").trim();
  if (!version) redirect("/admin/releases?error=missing");

  const result = await audited(consoleActor(),"release.pause",version,()=>pauseRelease(version));
  revalidatePath("/admin/releases");
  redirect(actionResultUrl(actionReturnTo(formData,"/admin/releases"),result.ok?{ok:"paused"}:{error:result.code},formData));
}

/** 回滚到上一个发布过的版本(/admin/releases) */
export async function rollbackReleaseAction(formData:FormData): Promise<void> {
  await requireRecentAdminSession(actionReturnTo(formData,"/admin/releases"));
  const result = await audited(consoleActor(),"release.rollback","previous",()=>rollbackRelease(consoleActor()));
  revalidatePath("/admin/releases");
  redirect(actionResultUrl(actionReturnTo(formData,"/admin/releases"),result.ok?{ok:"rolledback"}:{error:result.code},formData));
}

/** 设置强制更新的最低可用版本(/admin/releases) */
export async function setUpdatePolicyAction(formData:FormData):Promise<void> {
  const back=actionReturnTo(formData,"/admin/releases#update-policy");
  const session=await requireRecentAdminSession(back),target=readPolicyInput(formData);
  if(!target)redirect(actionResultUrl(back,{error:"policy"},formData));
  const ok=await audited(consoleActor(),"release.policy","global",()=>executePolicyPreview(target,String(formData.get("previewToken")??""),session.id)).catch(()=>false);
  revalidatePath("/admin/releases");
  redirect(actionResultUrl(back,ok?{ok:"policy"}:{error:"preview"},formData));
}

/** 手动触发月底出账(/admin/billing 的按钮);复用 cron 端点,结果摘要带回页面 */
export async function triggerMonthlyCloseAction(formData:FormData): Promise<void> {
  const back=actionReturnTo(formData,"/admin/billing");
  await requireRecentAdminSession(back);
  const result = await audited(consoleActor(),"billing.close","monthly",()=>triggerMonthlyClose());
  revalidatePath("/admin/billing");
  revalidatePath("/admin/dashboard");

  if (!result.ok) {
    // 只传稳定 code(no_secret / upstream),页面做白名单 —— 不把错误文案塞进 URL
    redirect(actionResultUrl(back,{error:result.code},formData));
  }
  redirect(actionResultUrl(back,{ok:"close",summary:result.summary},formData));
}
