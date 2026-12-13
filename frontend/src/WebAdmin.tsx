import {lazy,Suspense,useState,type FormEvent} from 'react';
import {api,go,notify,type Book} from './api';
import {Loading} from './components';
import AdminBooks from './AdminBooks';
import AdminVipOrders from './AdminVipOrders';
import AdminVipUsers from './AdminVipUsers';
import AdminReconciliation from './AdminReconciliation';
import AdminCollections from './portal/AdminCollections';
import {useVipResource} from './useVipResource';
import {centsFromMoney,vipDuration,type Plan} from './webTypes';

const AdminBookRequests=lazy(()=>import('./portal/AdminBookRequests'));
const AdminSiteNotices=lazy(()=>import('./portal/AdminSiteNotices'));
const AdminFnSource=lazy(()=>import('./portal/AdminFnSource'));
const tabs=[['books','图书发布'],['sources','飞牛书源'],['collections','精选书单'],['notices','公告与广告'],['requests','馆藏推荐'],['orders','订单核验'],['finance','收退款对账'],['users','读者与权益'],['plans','会员套餐'],['payment','收款说明']] as const;

export default function WebAdmin({hash,books,onChange}:{hash:string;books:Book[];onChange:()=>void}){
 const params=new URLSearchParams(hash.split('?')[1]||''),active=tabs.find(([id])=>id===params.get('tab'))?.[0]||'books';
 const [revision,setRevision]=useState(0);
 return <section className="page web-page">
  <header className="page-heading"><h1>管理后台</h1><button type="button" onClick={()=>setRevision(n=>n+1)}>刷新数据</button></header>
  <nav className="tabs web-admin-tabs" aria-label="后台管理">{tabs.map(([value,label])=><button type="button" key={value} className={active===value?'selected':''} aria-pressed={active===value} onClick={()=>go(value==='books'?'/admin':'/admin?tab='+value)}>{label}</button>)}</nav>
  {active==='books'?<AdminBooks onChange={onChange} refreshKey={revision}/>:
   active==='sources'?<Suspense fallback={<Loading/>}><AdminFnSource revision={revision} onChange={onChange}/></Suspense>:
   active==='collections'?<AdminCollections books={books} revision={revision}/>:
   active==='notices'?<Suspense fallback={<Loading/>}><AdminSiteNotices revision={revision}/></Suspense>:
   active==='requests'?<Suspense fallback={<Loading/>}><AdminBookRequests books={books} revision={revision}/></Suspense>:
   active==='orders'?<AdminVipOrders revision={revision} requested={params.get('order')||''} onChange={onChange}/>:
   active==='finance'?<AdminReconciliation revision={revision}/>:
   active==='users'?<AdminVipUsers revision={revision} onChange={onChange}/>:
   active==='plans'?<VipPlans revision={revision}/>:<PaymentSettings revision={revision}/>}
 </section>;
}

function VipPlans({revision}:{revision:number}){
 const result=useVipResource<Plan[]>('/admin/plans',revision);
 return <section className="rr-admin-vip">
  <header><h2>四种会员套餐</h2><p>价格以人民币元填写。调价不会改变已创建订单的金额。启用套餐后，还需要配置收款说明才能开放购买。</p></header>
  {result.error&&<p className="error" role="alert">{result.error}</p>}
  {result.loading&&!result.data?<Loading/>:result.data?.map(plan=><PlanEditor key={[plan.id,plan.name,plan.price_cents,plan.enabled].join(':')} plan={plan} onSaved={result.refresh}/>)}
 </section>;
}

function PlanEditor({plan,onSaved}:{plan:Plan;onSaved:()=>Promise<void>}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const save=async(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  const form=new FormData(event.currentTarget),value=String(form.get('price')||'').trim(),enabled=form.get('enabled')==='on';
  const cents=/^0+(?:\.0{1,2})?$/.test(value)?0:centsFromMoney(value);
  if(cents===null||enabled&&cents===0){setError('请输入有效金额，最多两位小数。上架套餐的价格必须大于 0。');return;}
  setBusy(true);setError('');
  try{await api('/admin/plans/'+plan.id,'PATCH',{name:form.get('name'),price_cents:cents,enabled});await onSaved();notify('套餐已保存。');}
  catch(error){setError((error as Error).message);}
  finally{setBusy(false);}
 };
 return <form className="web-admin-row web-settings-form" onSubmit={save}>
  <h3>{plan.name} · {vipDuration(plan.months,plan.lifetime)}</h3>
  <div className="form-grid"><label>套餐名称<input name="name" defaultValue={plan.name} maxLength={100} required/></label>
   <label>价格（人民币元）<input name="price" inputMode="decimal" defaultValue={(plan.price_cents/100).toFixed(2)} maxLength={14} required/></label></div>
  <label className="checkbox-row"><input name="enabled" type="checkbox" defaultChecked={plan.enabled}/>允许读者购买</label>
  {error&&<p className="error" role="alert">{error}</p>}
  <button className="rr-button rr-primary" type="submit" disabled={busy}>{busy?'正在保存…':'保存套餐'}</button>
 </form>;
}

function PaymentSettings({revision}:{revision:number}){
 const result=useVipResource<{instructions:string}>('/admin/payment-settings',revision);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const save=async(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  const instructions=new FormData(event.currentTarget).get('instructions');
  setBusy(true);setError('');
  try{await api('/admin/payment-settings','PATCH',{instructions});await result.refresh();notify('收款说明已保存。');}
  catch(error){setError((error as Error).message);}
  finally{setBusy(false);}
 };
 return <section className="rr-admin-vip">
  <header><h2>人工收款说明</h2><p>填写读者需要核对的收款方式、交易参考号要求和联系渠道。清空说明会暂停创建新订单。</p></header>
  {(error||result.error)&&<p className="error" role="alert">{error||result.error}</p>}
  {!result.data?result.loading&&<Loading/>:<form className="web-settings-form" onSubmit={save}>
   <label>收款与核验说明<textarea name="instructions" key={result.data.instructions} maxLength={10000} defaultValue={result.data.instructions} rows={10} placeholder="尚未配置收款方式"/></label>
   <button className="rr-button rr-primary" disabled={busy} type="submit">{busy?'正在保存…':'保存收款说明'}</button>
  </form>}
 </section>;
}
