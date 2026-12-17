"use client";
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { useSearchParams } from "next/navigation";
import { previewDedupeAction, previewUpdatePolicyAction } from "@/lib/admin/actions";
import type { PreviewResult } from "@/lib/admin/operationPreview";
import AdminSubmitButton from "./AdminSubmitButton";

/** 预览只读；确认后才提交。字段、返回上下文改变即废弃旧预览。 */
export default function OperationConfirmation({kind,label}:{kind:"policy"|"dedupe";label:string}) {
  const trigger=useRef<HTMLButtonElement>(null), generation=useRef(0);
  const search=useSearchParams();
  const {pending}=useFormStatus();
  const [preview,setPreview]=useState<PreviewResult|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState("");
  useEffect(()=>{
    generation.current++;setPreview(null);setLoading(false);
    const form=trigger.current?.form;
    const reset=()=>{generation.current++;setPreview(null);setLoading(false);};
    form?.addEventListener("input",reset);form?.addEventListener("change",reset);
    return()=>{generation.current++;form?.removeEventListener("input",reset);form?.removeEventListener("change",reset);};
  },[search]);
  const clear=()=>{generation.current++;setPreview(null);setError("");requestAnimationFrame(()=>trigger.current?.focus());};
  const start=async()=>{
    const form=trigger.current?.form;if(!form||!form.reportValidity())return;
    const current=++generation.current;setLoading(true);setError("");
    const data=new FormData(form);data.set("returnTo",location.pathname+location.search+(form.closest("details")?.id?`#${form.closest("details")!.id}`:location.hash));
    try{const result=kind==="policy"?await previewUpdatePolicyAction(data):await previewDedupeAction(data);if(current===generation.current)setPreview(result);}
    catch{if(current===generation.current)setError("预览暂不可用，请稍后重试；本次操作尚未执行。");}
    finally{if(current===generation.current)setLoading(false);}
  };
  return <div className="console-operation-confirmation">
    <button ref={trigger} hidden={preview?.ok} type="button" className="gravity-admin-mini-button" onClick={start} disabled={loading||pending}>{loading?"读取影响范围…":label}</button>
    {(error||(preview&&!preview.ok&&preview.error))&&<p role="alert" className="console-field-error">{error||(!preview?.ok&&preview?.error)}</p>}
    {preview?.ok&&<div className="console-action-confirmation" role="group" aria-label={`${label}影响预览`}>
      <input type="hidden" name="previewToken" value={preview.token}/>
      {preview.current&&preview.policy&&<dl><dt>最低支持版本</dt><dd>{preview.current.minimumSupportedVersion} → {preview.policy.minimumSupportedVersion}</dd><dt>升级方式</dt><dd>{preview.current.enforce==="hard"?"阻止旧版本使用":"提醒升级"} → {preview.policy.enforce==="hard"?"阻止旧版本使用":"提醒升级"}</dd><dt>提示文案</dt><dd>{preview.current.message||"无"} → {preview.policy.message||"无"}</dd></dl>}
      {preview.dedupe&&<dl><dt>用户租户</dt><dd>{preview.dedupe.tenantId}</dd><dt>事件模板</dt><dd>{preview.dedupe.templateKey}</dd><dt>去重键</dt><dd>{preview.dedupe.dedupeKey}</dd></dl>}
      {preview.counts&&<p>待发送 {preview.counts.pending} 条 · 已发送 {preview.counts.sent} 条 · 永久失败 {preview.counts.failed_permanent} 条</p>}
      <p>{preview.description}</p>
      <div><AdminSubmitButton className="gravity-primary-button" autoFocus>确认{kind==="policy"?"保存策略":"释放"}</AdminSubmitButton><button className="gravity-admin-mini-button" type="button" disabled={pending} onClick={clear}>取消</button></div>
    </div>}
  </div>;
}
