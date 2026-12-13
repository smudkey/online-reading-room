import {useSitePreferences} from './sitePreferences';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Eye,EyeOff} from 'lucide-react';
import {api} from './api';
import type {AuthState} from './webTypes';

export default function WebAuth({auth,onAuthenticated,initialView='login'}:{auth:AuthState;onAuthenticated:()=>Promise<void>;initialView?:'login'|'register'}){
 const {t}=useSitePreferences();
 const reset=new URLSearchParams(location.hash.split('?')[1]||location.search).get('token');
 const [view,setView]=useState(reset?'reset':initialView),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[visible,setVisible]=useState(false);
 const [email,setEmail]=useState(''),[code,setCode]=useState(''),[mailMessage,setMailMessage]=useState(''),[mailError,setMailError]=useState('');
 const [sending,setSending]=useState(false),[deadline,setDeadline]=useState(0),[remaining,setRemaining]=useState(0);
 const emailInput=useRef<HTMLInputElement>(null),codeInput=useRef<HTMLInputElement>(null),sendLock=useRef(false);
 const setup=auth.needs_setup;
 const verifyEmail=!setup&&view==='register'&&auth.registration_email_required===true;
 const mailReady=auth.registration_email_ready===true;
 useEffect(()=>{
  if(!deadline)return;
  const timer=window.setInterval(()=>{
   const next=Math.max(0,Math.ceil((deadline-Date.now())/1000));
   setRemaining(next);
   if(!next)window.clearInterval(timer);
  },250);
  return()=>window.clearInterval(timer);
 },[deadline]);
 const change=(next:string)=>{setView(next);setError('');setMessage('');setVisible(false);setEmail('');setCode('');setMailMessage('');setMailError('');};
 const sendCode=async()=>{
  if(!mailReady||sendLock.current||remaining||!emailInput.current?.reportValidity())return;
  sendLock.current=true;setSending(true);setMailError('');setMailMessage('');setError('');
  try{
   const result=await api<{retry_after:number}>('/auth/register/email-code','POST',{email:email.trim()});
   setDeadline(Date.now()+result.retry_after*1000);setRemaining(result.retry_after);
   setCode('');setMailMessage('若此邮箱可注册，请查收验证码，也可检查垃圾邮件。');
   codeInput.current?.focus();
  }catch(e){setMailError((e as Error).message);}
  finally{setSending(false);sendLock.current=false;}
 };
 const submit=async(e:FormEvent<HTMLFormElement>)=>{e.preventDefault();if(busy||sending||verifyEmail&&!mailReady)return;setBusy(true);setError('');setMessage('');const f=new FormData(e.currentTarget);try{
  if(view==='forgot'&&!setup){const result=await api('/auth/forgot-password','POST',{email:f.get('email')});setMessage(result.message||'如果该邮箱已注册，重置说明将发送到邮箱。');}
  else if(view==='reset'&&!setup){await api('/auth/reset-password','POST',{token:f.get('token'),password:f.get('password')});setMessage('密码已重置，请使用新密码登录。');setVisible(false);setView('login');}
  else {await api('/auth/'+(setup?'setup':view==='register'?'register':'login'),'POST',{username:f.get('username'),password:f.get('password'),...(setup||view==='register'?{email:f.get('email')}:{}),...(verifyEmail?{email_code:f.get('email_code')}:{}),...(setup?{token:f.get('token')}: {})});await onAuthenticated();}
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 return <div className="auth-page web-auth"><p className="muted">{setup?t("首次设置将创建管理员账号。"):view==='forgot'?t("输入注册邮箱，获取重置密码的说明。"):view==='reset'?t("请为账号设置新密码。"):view==='register'?t("注册后即可保存书单、笔记和阅读进度。"):t("登录后继续阅读，并保留你的进度。")}</p>
 {!setup&&<div className="tabs" role="group" aria-label={t("账号操作")}><button disabled={busy||sending} className={view==='login'?'selected':''} aria-pressed={view==='login'} onClick={()=>change('login')}>{t("登录")}</button><button disabled={busy||sending} className={view==='register'?'selected':''} aria-pressed={view==='register'} onClick={()=>change('register')}>{t("注册")}</button></div>}
 <form onSubmit={submit} key={setup?'setup':view}>
 {setup&&<label>{t("首次设置码")}<input name="token" autoComplete="off" required/><small>{t("填写服务端数据目录 setup-token.txt 中的设置码。")}</small></label>}
 {(setup||['login','register'].includes(view))&&<label>{t("用户名")}<input name="username" autoComplete="username" autoFocus={!setup} required minLength={3} maxLength={40}/></label>}
 {(setup||['register','forgot'].includes(view))&&<label>{t("电子邮箱")}<input ref={emailInput} type="email" name="email" autoComplete="email" maxLength={254} required value={email} readOnly={sending}
  onChange={event=>{setEmail(event.target.value);setCode('');setMailError('');setMailMessage('');}}/></label>}
 {verifyEmail&&<div className="rr-email-code">
  <label htmlFor="rr-signup-email-code">{t('邮箱验证码')}</label>
  <div className="rr-email-code-controls">
   <input id="rr-signup-email-code" ref={codeInput} name="email_code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
    value={code} disabled={!mailReady} required aria-describedby="rr-signup-code-hint" onChange={event=>setCode(event.target.value.replace(/\D/g,'').slice(0,6))}/>
   <button className="rr-button" type="button" disabled={!mailReady||busy||sending||remaining>0||!email.trim()} onClick={()=>void sendCode()}>
    {sending?t('正在发送验证码…'):remaining?t('{count} 秒后重发',{count:remaining}):t('发送验证码')}
   </button>
  </div>
  <small id="rr-signup-code-hint">{t(mailReady?'输入邮件中的 6 位验证码，10 分钟内有效。':'邮箱验证暂不可用，请联系管理员')}</small>
  {mailError&&<p className="error" role="alert">{t(mailError)}</p>}
  {mailMessage&&<p className="rr-email-code-status" role="status">{t(mailMessage)}</p>}
 </div>}
 {view==='reset'&&!setup&&<label>{t("重置令牌")}<input name="token" defaultValue={reset||''} autoComplete="off" required/></label>}
 {(setup||view!=='forgot')&&<div className="rr-password-field"><label htmlFor="rr-auth-password">{view==='reset'?t("新密码"):t("密码")}</label><div><input id="rr-auth-password" name="password" type={visible?'text':'password'} autoComplete={!setup&&view==='login'?'current-password':'new-password'} minLength={!setup&&view==='login'?undefined:12} aria-describedby={setup||view!=='login'?'rr-password-hint':undefined} required/><button className="rr-icon-button" type="button" aria-label={visible?t("隐藏密码"):t("显示密码")} aria-pressed={visible} onClick={()=>setVisible(value=>!value)}>{visible?<EyeOff size={18}/>:<Eye size={18}/>}</button></div>{(setup||view!=='login')&&<small id="rr-password-hint">{t("至少 12 个字符，支持密码管理器。")}</small>}</div>}
 {error&&<p className="error" role="alert">{t(error)}</p>}{message&&<p className="web-notice" role="status">{t(message)}</p>}
 <button className="primary" disabled={busy||sending||verifyEmail&&!mailReady}>{busy?t("正在提交…"):setup?t("创建管理员账号"):view==='register'?t("创建读者账号"):view==='forgot'?t("发送重置邮件"):view==='reset'?t("重置密码"):t("登录书库")}</button>
 </form>{!setup&&view==='login'&&<button className="text-button" onClick={()=>change('forgot')}>{t("忘记密码")}</button>}
 </div>;
}
