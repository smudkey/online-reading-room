import {useSitePreferences} from './sitePreferences';
import {useEffect,useRef,useState,type ChangeEvent} from 'react';
import {api} from './api';
import {requestJson} from './request';
import {AccountAvatar,MemberMark} from './portal/AccountIdentity';
import PageIntro from './portal/PageIntro';
import {membershipLabel,money,orderLabel,refundLabel,vipDate,type AuthState,type Order} from './webTypes';

export default function WebAccount({auth,hash,onChange,onLogout}:{auth:AuthState;hash:string;onChange:()=>Promise<void>;onLogout:()=>Promise<void>}){
 const {t,locale}=useSitePreferences();
 const [avatarBusy,setAvatarBusy]=useState(false),[avatarError,setAvatarError]=useState(''),[avatarMessage,setAvatarMessage]=useState('');
 const [orders,setOrders]=useState<Order[]|null>(null),[orderError,setOrderError]=useState(''),[reload,setReload]=useState(0),[limit,setLimit]=useState(6);
 const [passwordBusy,setPasswordBusy]=useState(false),[passwordError,setPasswordError]=useState('');
 const avatarInput=useRef<HTMLInputElement>(null),orderHeading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{
  let live=true;
  api<Order[]>('/orders').then(value=>{if(live){setOrders(value);setOrderError('');}},err=>{if(live)setOrderError(err.message);});
  return()=>{live=false;};
 },[reload]);
 useEffect(()=>{if(new URLSearchParams(hash.split('?')[1]||'').get('tab')==='orders')orderHeading.current?.focus();},[hash]);
 const saveAvatar=async(event?:ChangeEvent<HTMLInputElement>)=>{
  const file=event?.target.files?.[0];
  if(event){event.target.value='';if(!file)return;}
  setAvatarError('');setAvatarMessage('');
  if(file&&(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>2*1024*1024)){
   setAvatarError('请选择不超过 2 MB 的 JPG、PNG 或 WebP 图片');return;
  }
  setAvatarBusy(true);
  try{
   if(file)await requestJson('/api/me/avatar',{method:'PUT',headers:{'X-Requested-With':'NASReader','Content-Type':file.type},body:file});
   else await api('/me/avatar','DELETE');
   await onChange();
   setAvatarMessage(file?'头像已更新':'已恢复默认头像');
  }catch(err){setAvatarError((err as Error).message);}
  finally{setAvatarBusy(false);}
 };
 return <section className="rr-wrap web-account">
  <PageIntro title={t("我的账号")} description={t("管理个人资料、会员订单与账号安全。")} actions={<button type="button" className="rr-button" onClick={()=>void onLogout()}>{t("退出登录")}</button>}/>
  <div className="rr-account-layout">
  <section className="rr-account-profile" aria-labelledby="rr-profile-heading">
  <h2 id="rr-profile-heading">{t("个人资料")}</h2>
  <div className="rr-profile-identity"><AccountAvatar revision={auth.user?.avatar_revision} large/><div>
   <h3>{auth.user?.username}{auth.membership?.active&&<MemberMark/>}</h3><p>{auth.user?.email}</p><p>{auth.membership?.active&&!auth.membership.lifetime?t("VIP 有效至 {date}",{date:vipDate(auth.membership.expires_at,locale)}):t(membershipLabel(auth.membership))}</p><a className="rr-link" href="#/membership?tab=benefits">{t("查看会员权益")}</a>
  </div></div>
  <div className="rr-profile-actions">
   <a className="rr-button" href="#/experience">{t("阅读成长")}</a>
   <input ref={avatarInput} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={event=>void saveAvatar(event)}/>
   <button type="button" disabled={avatarBusy} onClick={()=>avatarInput.current?.click()}>{avatarBusy?t("正在保存…"):t("设置头像")}</button>
   {auth.user?.avatar_revision&&<button type="button" disabled={avatarBusy} onClick={()=>void saveAvatar()}>{t("恢复默认头像")}</button>}
  </div>
  <p className="muted fine">{t("支持 JPG、PNG、WebP，最大 2 MB。")}</p>
  {avatarMessage&&<p role="status">{avatarMessage}</p>}{avatarError&&<p className="error" role="alert">{avatarError}</p>}
  </section>
  <section className="rr-account-orders" id="account-orders" aria-labelledby="rr-account-order-heading">
   <h2 ref={orderHeading} tabIndex={-1} id="rr-account-order-heading">{t("我的订单")}</h2>
   {orderError?<p className="error" role="alert">{orderError} <button type="button" onClick={()=>{setOrderError('');setReload(x=>x+1);}}>{t("重新加载")}</button></p>:!orders?<p className="muted" role="status">{t("正在加载订单…")}</p>:
    !orders.length?<p className="muted">{t("你还没有会员订单。")}</p>:
     <ul className="rr-profile-orders">{orders.slice(0,limit).map(order=><li key={order.id}>
      <div><a className="rr-meta-link" href={'#/membership?tab=orders&order='+encodeURIComponent(order.id)}>{order.plan_name||order.plan?.name||t("VIP 会员")}</a><span className="web-badge">{t(orderLabel(order.status))}</span></div>
      <strong>{money(order.price_cents)}</strong><small>{t("订单号")} {order.id} · {vipDate(order.created_at)}</small>
      {order.refunded_cents? <small>{t(refundLabel(order))} {money(order.refunded_cents)}</small>:null}
     </li>)}</ul>}
   <div className="rr-profile-actions">{orders&&orders.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+6)}>{t("显示更多订单")}</button>}<a className="rr-button" href="#/membership?tab=orders">{t("前往会员中心")}</a></div>
  </section>
  <section className="rr-account-security" aria-labelledby="rr-security-heading"><h2 id="rr-security-heading">{t("修改密码")}</h2>
   <form className="web-settings-form" onSubmit={async e=>{
    e.preventDefault();const f=new FormData(e.currentTarget);setPasswordBusy(true);setPasswordError('');
    try{await api('/auth/change-password','POST',{current_password:f.get('current_password'),new_password:f.get('new_password')});await onChange();}
    catch(err){setPasswordError((err as Error).message);}
    finally{setPasswordBusy(false);}
   }}><label>{t("当前密码")}<input name="current_password" type="password" autoComplete="current-password" required/></label>
    <label>{t("新密码")}<input name="new_password" type="password" minLength={12} autoComplete="new-password" required/><small>{t("至少 12 个字符。")}</small></label>
    <button className="primary" disabled={passwordBusy}>{passwordBusy?t("正在保存…"):t("修改密码")}</button>
    {passwordError&&<p className="error" role="alert">{passwordError}</p>}
   </form>
  </section>
  </div>
 </section>;
}
