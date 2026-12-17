"use client";

import { useEffect, useState } from "react";
import { DRAFT_PREFIX } from "@/lib/admin/drafts";
import { ArrowRight, Eye, EyeOff, LoaderCircle, LockKeyhole } from "lucide-react";
import styles from "@/app/admin/login.module.css";

export default function AdminLoginForm({ error, reauth = false, otpRequired = false, returnTo = "/admin/dashboard#security" }: { error: boolean; reauth?: boolean; otpRequired?: boolean; returnTo?: string }) {
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [serviceError,setServiceError]=useState("");
  useEffect(()=>{if(!reauth)try{for(const key of Object.keys(sessionStorage))if(key.startsWith(DRAFT_PREFIX))sessionStorage.removeItem(key);}catch{}},[reauth]);
  return <form className={styles.form} action={reauth ? "/api/admin/reauth" : "/api/admin/login"} method="post" onSubmit={async event => {
    event.preventDefault();
    if (pending) { event.preventDefault(); return; }
    const form=event.currentTarget;
    setPending(true);setServiceError("");
    try {const response=await fetch(form.action,{method:"POST",body:new FormData(form),credentials:"same-origin"});
      if(response.redirected&&new URL(response.url).origin===location.origin){location.assign(response.url);return;}
      setServiceError(response.status===429?"验证尝试过于频繁，请稍后重试；原任务地址与输入已保留。":"验证服务暂不可用，请稍后重试。");
    }catch{setServiceError("网络连接失败，请检查连接后重试。");}
    setPending(false);
  }} aria-busy={pending}>
    <input type="hidden" name="returnTo" value={returnTo} />
    {reauth && <p className={styles.note}>完成验证后返回原页面，本次修改尚未保存。</p>}
    {error && <div id="admin-login-error" className={styles.error} role="alert">账号、密码或验证码不正确，请核对后重试。</div>}
    {serviceError&&<div className={styles.error} role="alert">{serviceError}</div>}
    <label htmlFor="admin-account">管理员账号</label>
    <input id="admin-account" name="account" autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="输入管理员账号" required aria-describedby={error ? "admin-login-error" : undefined} />
    <label htmlFor="admin-password">密码</label>
    <div className={styles.password}>
      <input id="admin-password" name="password" type={visible ? "text" : "password"} autoComplete="current-password" placeholder="输入密码" required aria-describedby={error ? "admin-login-error" : undefined} />
      <button type="button" onClick={() => setVisible(value => !value)} aria-label={visible ? "隐藏密码" : "显示密码"} aria-pressed={visible}>{visible ? <EyeOff size={19}/> : <Eye size={19}/>}</button>
    </div>
    {otpRequired&&<><label htmlFor="admin-otp">动态验证码</label>
    <input id="admin-otp" name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} placeholder="验证器中的 6 位验证码" required /></>}
    <button className={`${styles.submit} btn energy-btn`} type="submit" disabled={pending}>{pending ? <><LoaderCircle className={styles.spinner} size={19}/>{reauth ? "正在验证…" : "正在登录…"}</> : <>{reauth ? "验证并继续" : "登录管理台"}<ArrowRight size={19}/></>}</button>
    <p className={styles.note}><LockKeyhole size={17}/><span>仅限已授权的管理员使用。普通用户请在 Gravity 桌面客户端登录。</span></p>
  </form>;
}
