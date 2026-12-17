"use client";
import { useEffect, useState, type FormEvent } from "react";
import "./recovery.css";

export default function RecoveryForm({requestOnly=false}:{requestOnly?:boolean}) {
  const [token,setToken]=useState("");
  const [ready,setReady]=useState(requestOnly);
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [confirmation,setConfirmation]=useState("");
  const [visible,setVisible]=useState(false);
  const [busy,setBusy]=useState(false);
  const [done,setDone]=useState(false);
  const [error,setError]=useState("");
  const [cooldown,setCooldown]=useState(0);
  useEffect(()=>{
    if(requestOnly)return;
    const hash=window.location.hash;
    if(hash){setToken(new URLSearchParams(hash.slice(1)).get("token") ?? "");window.history.replaceState(null,"",window.location.pathname);}
    setReady(true);
  },[requestOnly]);
  useEffect(()=>{if(!cooldown)return;const timer=setTimeout(()=>setCooldown(c=>c-1),1000);return()=>clearTimeout(timer);},[cooldown]);
  async function submit(event:FormEvent) {
    event.preventDefault();if(busy || (requestOnly && cooldown))return;
    if(!requestOnly && password!==confirmation){setError("两次输入的密码不一致");return;}
    if(!requestOnly && (password.length<8 || password.length>128 || !/[a-zA-Z]/.test(password) || !/\d/.test(password))){setError("密码需8–128位，并同时包含字母和数字");return;}
    setBusy(true);setError("");
    try {
      const response=await fetch(`/api/v1/auth/${requestOnly ? "forgot-password" : "reset-password"}`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(requestOnly ? {email} : {token,password}),cache:"no-store"});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error || "服务暂不可用，请稍后重试");
      setDone(true);setPassword("");setConfirmation("");
      if(requestOnly)setCooldown(60);else setToken("");
    } catch(error){setError(error instanceof Error ? error.message : "无法连接服务，请稍后重试");}
    finally {setBusy(false);}
  }
  return <main className="password-recovery"><section aria-labelledby="recovery-title"><a className="recovery-brand" href="/">Gravity</a><h1 id="recovery-title">{requestOnly ? "找回密码" : done ? "密码已重置" : "设置新密码"}</h1><p>{requestOnly ? "输入注册邮箱，通过邮件链接设置新密码。" : done ? "请返回 Gravity，使用新密码登录。其他设备也需要重新登录。" : "新密码需8–128位，并同时包含字母和数字。"}</p>
    {requestOnly && done && <p role="status" className="recovery-notice">若该邮箱已注册，将收到重置邮件。链接30分钟内有效，请检查收件箱及垃圾邮件。</p>}
    {!requestOnly && ready && !token && !done ? <p role="alert">链接不完整，请重新申请重置邮件。</p> : !done || requestOnly ? <form onSubmit={submit}>
      {requestOnly ? <label>注册邮箱<input type="email" autoComplete="email" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} disabled={busy}/></label> : <>
        <label>新密码<input type={visible ? "text" : "password"} autoComplete="new-password" minLength={8} maxLength={128} required value={password} onChange={e=>setPassword(e.target.value)} disabled={busy}/></label>
        <label>确认新密码<input type={visible ? "text" : "password"} autoComplete="new-password" required maxLength={128} value={confirmation} onChange={e=>setConfirmation(e.target.value)} disabled={busy}/></label>
        <label className="recovery-toggle"><input type="checkbox" checked={visible} onChange={e=>setVisible(e.target.checked)}/>显示密码</label>
      </>}
      {error && <p role="alert" className="recovery-error">{error}</p>}
      <button type="submit" disabled={busy || !ready || (requestOnly && cooldown>0)}>{busy ? "正在提交…" : requestOnly ? cooldown ? `${cooldown} 秒后可重新申请` : "发送重置邮件" : "确认重置密码"}</button>
    </form> : null}
    {!requestOnly && !done && <a href="/forgot-password">重新申请重置邮件</a>}
    <a className="recovery-home" href="/">返回官网</a>
  </section></main>;
}
