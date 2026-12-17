"use client";
import {useEffect,useRef,useState} from 'react';

export default function AdminReauthDialog({signedOut,onVerified,onCancel,workflow=false}:{signedOut:boolean;workflow?:boolean;onVerified:()=>void;onCancel:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),busy=useRef(false);
 const [login,setLogin]=useState(signedOut),[pending,setPending]=useState(false),[error,setError]=useState('');
 useEffect(()=>{const previous=document.activeElement as HTMLElement|null;const element=dialog.current; element?.showModal();return()=>{element?.close();previous?.focus();};},[]);
 return <dialog ref={dialog} className="console-reauth-dialog" aria-labelledby="reauth-title" aria-describedby="reauth-description" onCancel={event=>{event.preventDefault();if(!busy.current)onCancel();}}>
  <h2 id="reauth-title">{login?'登录后继续保存':'验证身份并保存'}</h2>
  <p id="reauth-description">{login?'登录已过期。':workflow?'发布工作流前需要确认管理员身份。':'保存密钥前需要确认管理员身份。'}当前输入已保留，验证成功后继续本次保存。</p>
  <form autoComplete="on" onSubmit={async event=>{
   event.preventDefault();if(busy.current)return;
   busy.current=true;setPending(true);setError('');
   const form=event.currentTarget;
   try{
    const response=await fetch(login?'/api/admin/login':'/api/admin/reauth',{method:'POST',headers:{Accept:'application/json'},body:new FormData(form),credentials:'same-origin'});
    const result=await response.json().catch(()=>null);
    if(response.ok&&result?.ok===true){form.reset();onVerified();return;}
    if(response.status===401&&result?.error==='session_expired'){setLogin(true);setError('登录已过期，请再次确认账号和密码后继续。');}
    else setError(response.status===429?'验证过于频繁，请稍后重试。':result?.error==='invalid_credentials'?'账号、密码或验证码不正确，请核对后重试。':'验证服务暂不可用，请稍后重试。');
   }catch{setError('连接失败，请重试。当前配置输入已保留。');}
   finally{busy.current=false;setPending(false);}
  }} aria-busy={pending}>
   <input type="hidden" name="returnTo" value={workflow?'/admin/production/workflows':'/admin/production/services'}/>
   <label htmlFor="reauth-account">管理员账号<input id="reauth-account" name="account" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus disabled={pending}/></label>
   <label htmlFor="reauth-password">密码<input id="reauth-password" name="password" type="password" autoComplete="current-password" required disabled={pending}/></label>
   <label htmlFor="reauth-otp">动态验证码（已启用时填写）<input id="reauth-otp" name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} disabled={pending}/></label>
   {error&&<p className="console-field-error" role="alert">{error}</p>}
   <div className="console-reauth-actions"><button className="gravity-admin-mini-button" type="button" onClick={onCancel} disabled={pending}>取消</button><button className="gravity-primary-button" type="submit" disabled={pending}>{pending?'正在验证…':'验证并保存'}</button></div>
  </form>
 </dialog>;
}
