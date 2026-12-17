import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function PrivacyControls() {
  const [request,setRequest]=useState<{id:string;status:string;updatedAt:string}|null>(null);
  const [password,setPassword]=useState("");
  const [confirm,setConfirm]=useState(false);
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [loadError,setLoadError]=useState("");
  const [message,setMessage]=useState("");
  const [failed,setFailed]=useState(false);
  async function refresh() {
    setLoading(true);setLoadError("");
    try {setRequest((await window.gravity.privacy.status()).request);}
    catch {setLoadError("申请状态读取失败，请检查云端登录状态后重试。");}
    finally {setLoading(false);}
  }
  useEffect(()=>{void refresh();},[]);
  async function run(action:"export"|"request"|"cancel") {
    if(busy)return;
    setBusy(true);setMessage("");setFailed(false);
    const current=password;setPassword("");
    try {
      const result=await window.gravity.privacy.action(action,current);
      setMessage(result.cancelled?"已取消导出，未写入文件。":result.message??"操作完成");
      setConfirm(false);
      if(action!=="export")await refresh();
    } catch(error) {setFailed(true);setMessage(error instanceof Error?error.message:"操作未完成，请重试");}
    finally {setBusy(false);}
  }
  const pending=request?.status==="requested";
  return <Card><CardHeader><CardTitle>数据与账号</CardTitle><CardDescription>导出云端业务数据，或申请由工作人员协助注销。</CardDescription></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm text-muted-foreground">导出包含档案、计划、内容、对话、素材元数据及发布指标；不包含本机素材文件、系统保存的凭据或账单。用户在正文中输入的信息会原样保留，请妥善保管文件。</p>
      {loading?<p role="status">正在读取申请状态…</p>:loadError?<div role="alert"><p>{loadError}</p><Button variant="outline" onClick={()=>void refresh()} disabled={busy}>重试读取</Button></div>:pending?<p role="status" className="text-sm break-all">人工注销申请已登记，尚未删除数据。申请编号：{request.id}</p>:<p className="text-sm text-muted-foreground">{request?.status==="cancelled"?"上一份注销申请已撤回。":"当前没有待处理的注销申请。"}</p>}
      <div className="space-y-2"><Label htmlFor="privacy-password">当前登录密码</Label><Input id="privacy-password" type="password" autoComplete="current-password" maxLength={128} value={password} onChange={event=>setPassword(event.target.value)} disabled={busy}/></div>
      {!pending&&<label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-primary" checked={confirm} onChange={event=>setConfirm(event.target.checked)} disabled={busy||loading||!!loadError}/><span>我申请人工注销。工作人员需先核对云端数据、计费记录、本地素材与备份的处理范围；提交后账号仍可使用，处理前可撤回。</span></label>}
      <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy||!password} onClick={()=>void run("export")}>导出云端业务数据</Button>
        <Button variant="outline" disabled={busy||!password||loading||!!loadError||(!pending&&!confirm)} onClick={()=>void run(pending?"cancel":"request")}>{pending?"撤回注销申请":"提交人工注销申请"}</Button></div>
      {busy&&<p role="status" className="text-sm">正在处理，请稍候…</p>}
      {message&&<p role={failed?"alert":"status"} className="text-sm">{message}</p>}
      <p className="text-sm text-muted-foreground">大批量数据、账单导出或申请处理进度，请联系 privacy@gravitycn.com 并提供申请编号。退出登录不会删除账号。</p>
    </CardContent></Card>;
}
