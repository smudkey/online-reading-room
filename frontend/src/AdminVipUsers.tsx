import {useState,type FormEvent} from 'react';
import {api,notify} from './api';
import {Dialog,Loading} from './components';
import {RequestError} from './request';
import {useVipResource} from './useVipResource';
import VipGrantPeriod,{VipGrantStatus} from './VipGrantPeriod';
import {membershipLabel,vipDate,vipDuration,type Membership,type VipGrant,type VipLedger,type VipRevocation,type WebUser} from './webTypes';

type ManagedUser=WebUser&{membership?:Membership};
type Decision={title:string;description:string;run:(note:string)=>Promise<unknown>};

function GrantHistory({user,revision,onRevoke}:{user:ManagedUser;revision:number;onRevoke:(grant:VipGrant)=>void}){
 const result=useVipResource<VipLedger>('/admin/users/'+user.id+'/membership',revision);
 if(result.error)return <p className="error" role="alert">{result.error}</p>;
 if(!result.data)return <Loading/>;
 if(!result.data.grants.length)return <p className="muted">此读者还没有权益记录。</p>;
 return <ul className="rr-vip-grants">{result.data.grants.map(grant=><li key={grant.id}>
  <div><div className="rr-vip-grant-line"><strong>{grant.source==='manual'?'手动赠送':'订单开通'} · {vipDuration(grant.months,grant.lifetime)}</strong><VipGrantStatus grant={grant}/></div>
   <VipGrantPeriod grant={grant}/>
   {grant.note&&<small>内部记录：{grant.note}</small>}</div>
  {grant.order_id?<a className="rr-button" href={'#/admin?tab=orders&order='+encodeURIComponent(grant.order_id)}>查看订单</a>:grant.source==='manual'&&grant.state!=='revoked'&&<button className="rr-button" type="button" onClick={()=>onRevoke(grant)}>撤销此项赠送</button>}
 </li>)}</ul>;
}

export default function AdminVipUsers({revision,onChange}:{revision:number;onChange:()=>void}){
 const result=useVipResource<ManagedUser[]>('/admin/users',revision);
 const [query,setQuery]=useState(''),[limit,setLimit]=useState(12),[open,setOpen]=useState(''),[ledgerRevision,refreshLedger]=useState(0);
 const [decision,setDecision]=useState<Decision|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [revoke,setRevoke]=useState<{user:ManagedUser;grant:VipGrant}|null>(null);
 const rows=(result.data||[]).filter(user=>[user.username,user.email].some(value=>value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
 const choose=(next:Decision)=>{setDecision(next);setError('');};
 const update=async()=>{await result.refresh();refreshLedger(n=>n+1);onChange();};
 const submit=async(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  if(!decision||busy)return;
  const reason=String(new FormData(event.currentTarget).get('note')||'').trim();
  if(reason.length<2){setError('请填写至少 2 个字符的操作原因。');return;}
  setBusy(true);setError('');
  try{await decision.run(reason);setDecision(null);notify('会员权益已更新。');await update();}
  catch(error){setError((error as Error).message);}
  finally{setBusy(false);}
 };
 return <section className="rr-admin-vip">
  <header><h2>读者与会员权益</h2><p>赠送、付费开通和撤销均有记录。付费权益请从对应订单处理。</p></header>
  <div className="rr-vip-admin-toolbar"><label>查找读者<input type="search" placeholder="用户名或邮箱" value={query} onChange={event=>{setQuery(event.target.value);setLimit(12);}}/></label><span aria-live="polite">{rows.length} 位读者</span></div>
  {result.error&&<p className="error" role="alert">{result.error}</p>}
  {result.loading&&!result.data?<Loading/>:rows.length===0?<p className="rr-vip-admin-empty">没有匹配的读者。</p>:
   <ul className="rr-admin-vip-list">{rows.slice(0,limit).map(user=><li key={user.id}>
    <article>
     <header><div><h3>{user.username}</h3><span>{user.email} · {user.role==='admin'?'管理员':'读者'}</span></div><span className="web-badge">{membershipLabel(user.membership)}</span></header>
     <button type="button" className="rr-button" aria-expanded={open===user.id} onClick={()=>setOpen(current=>current===user.id?'':user.id)}>{open===user.id?'收起权益明细':'查看权益明细'}</button>
     {open===user.id&&<div className="rr-vip-user-details">
      <GrantHistory user={user} revision={ledgerRevision+revision} onRevoke={grant=>setRevoke({user,grant})}/>
      {!user.membership?.lifetime&&<form className="web-inline-form" onSubmit={event=>{
       event.preventDefault();
       const value=new FormData(event.currentTarget).get('duration'),lifetime=value==='lifetime',months=lifetime?0:Number(value);
       choose({title:'赠送 VIP 权益',description:'将为 '+user.username+' 赠送 '+vipDuration(months,lifetime)+'。赠送不生成订单。',run:note=>api('/admin/users/'+user.id+'/membership','POST',{months,lifetime,note})});
      }}><label>赠送期限<select name="duration" defaultValue="1"><option value="1">1 个自然月</option><option value="3">3 个自然月</option><option value="12">12 个自然月</option><option value="lifetime">终身权益</option></select></label>
       <button type="submit" className="rr-button rr-primary">赠送 VIP</button></form>}
     </div>}
    </article>
   </li>)}</ul>}
  {rows.length>limit&&<button className="rr-button" type="button" onClick={()=>setLimit(n=>n+12)}>显示更多读者</button>}
  {decision&&<Dialog className="rr-vip-checkout" title={decision.title} onClose={()=>{if(!busy)setDecision(null);}}>
   <p>{decision.description}</p><form className="web-settings-form" onSubmit={submit}>
    <label>内部操作原因<textarea name="note" minLength={2} maxLength={2000} rows={3} required/></label>
    {error&&<p className="error" role="alert">{error}</p>}
    <div className="row wrap"><button type="button" className="rr-button" disabled={busy} onClick={()=>setDecision(null)}>返回</button><button type="submit" className="rr-button rr-primary" disabled={busy}>{busy?'正在保存…':'确认'+decision.title}</button></div>
   </form>
  </Dialog>}
  {revoke&&<RevokeGiftDialog user={revoke.user} grant={revoke.grant} onClose={()=>setRevoke(null)} onSaved={()=>{setRevoke(null);void update();}}/>}
 </section>;
}

function RevokeGiftDialog({user,grant,onClose,onSaved}:{user:ManagedUser;grant:VipGrant;onClose:()=>void;onSaved:()=>void}){
 const route='/admin/users/'+user.id+'/membership/'+grant.id;
 const {data:preview,loading,error:loadError,refresh}=useVipResource<VipRevocation>(route+'/preview-revoke',0);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[needsReview,setNeedsReview]=useState(false);
 const submit=async(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  if(!preview||loading||loadError||busy||needsReview)return;
  const reason=String(new FormData(event.currentTarget).get('note')||'').trim();
  if(reason.length<2){setError('请填写至少 2 个字符的操作原因。');return;}
  setBusy(true);setError('');
  try{
   await api(route,'DELETE',{note:reason,ledger_revision:preview.ledger_revision});
   notify('已撤销此项赠送。');onSaved();
  }catch(e){setError((e as Error).message);setNeedsReview(e instanceof RequestError&&e.status===409);}
  finally{setBusy(false);}
 };
 return <Dialog className="rr-vip-checkout" title="撤销此项赠送" onClose={()=>{if(!busy)onClose();}}>
  <p>{user.username} · {vipDuration(grant.months,grant.lifetime)}。请核对撤销后读者还剩哪些权益。</p>
  {!preview&&loading&&<Loading/>}
  {preview&&<dl className="rr-vip-impact" aria-label="撤销影响" aria-busy={loading}>
   <div><dt>撤销前</dt><dd>{impactLabel(preview.before)}</dd></div>
   <div><dt>撤销后</dt><dd>{impactLabel(preview.after)}</dd></div>
  </dl>}
  <form className="web-settings-form" onSubmit={submit}>
   <label>内部操作原因<textarea name="note" minLength={2} maxLength={2000} rows={3} required/></label>
   {(loadError||error)&&<p className="error" role="alert">{loadError||error}</p>}
   <div className="row wrap"><button type="button" className="rr-button" disabled={busy} onClick={onClose}>返回</button>
    {(loadError||error)&&<button type="button" className="rr-button" disabled={busy||loading} onClick={()=>{setError('');setNeedsReview(false);void refresh();}}>重新核对</button>}
    <button type="submit" className="rr-button rr-primary" disabled={busy||loading||!preview||!!loadError||needsReview}>{busy?'正在撤销…':'确认撤销此项赠送'}</button>
   </div>
  </form>
 </Dialog>;
}

const impactLabel=(state:Membership)=>!state.active&&state.expires_at?'VIP 已于 '+vipDate(state.expires_at)+' 到期':membershipLabel(state);
