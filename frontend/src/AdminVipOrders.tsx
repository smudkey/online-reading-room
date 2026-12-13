import {useEffect,useMemo,useState,type FormEvent} from 'react';
import {api,notify} from './api';
import {Dialog,Loading} from './components';
import {OrderBadge,OrderRefundSummary} from './MembershipOrderCard';
import AdminRefundDialog from './AdminRefundDialog';
import {useVipResource} from './useVipResource';
import {centsFromMoney,money,orderIsOpen,vipDate,type Order} from './webTypes';

const noOrders:Order[]=[];
const views=[['submitted','待核验'],['needs_action','待补正'],['pending','待提交'],['history','已结案'],['all','全部']] as const;
type View=typeof views[number][0];
const matchesView=(order:Order,key:View)=>key==='all'||(key==='history'?!orderIsOpen(order):order.status===key);
type Action='confirm'|'return'|'close'|'revoke';
const actionCopy:Record<Action,{title:string;description:string}> = {
 confirm:{title:'核验并确认收款',description:'以银行或收款渠道的到账记录为准。确认后立即发放会员权益。'},
 return:{title:'退回补正',description:'说明会显示在读者的订单中。对方可以在原订单补交凭证。'},
 close:{title:'关闭未完成订单',description:'仅在未实际收款，或已在线下退款时关闭。关闭后这笔订单不会开通会员。'},
 revoke:{title:'撤销该订单权益',description:'仅处理这笔订单发放的权益，不登记退款。需要退款时，请在收款渠道处理后登记。'},
};

export default function AdminVipOrders({revision,requested,onChange}:{revision:number;requested:string;onChange:()=>void}){
 const resource=useVipResource<Order[]>('/admin/orders',revision);
 const [view,setView]=useState<View>(requested?'all':'submitted'),[query,setQuery]=useState(requested),[limit,setLimit]=useState(15);
 const [decision,setDecision]=useState<{action:Action;order:Order}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [refundOrder,setRefundOrder]=useState<Order|null>(null);
 const rows=resource.data||noOrders;
 const counts=useMemo(()=>views.map(([key])=>rows.filter(order=>matchesView(order,key)).length),[rows]);
 const term=query.trim().toLocaleLowerCase();
 const filtered=rows.filter(order=>matchesView(order,view)&&[order.id,order.username,order.reference,order.payment_reference,order.plan_name].some(value=>value?.toLocaleLowerCase().includes(term)));
 useEffect(()=>{setView(requested?'all':'submitted');setQuery(requested);setLimit(15);},[requested]);
 const choose=(order:Order,action:Action)=>{setError('');setDecision({order,action});};
 const submit=async(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  if(!decision||busy)return;
  const form=new FormData(event.currentTarget),{order,action}=decision,text=String(form.get('note')||'').trim();
  if(text.length<2){setError('请填写至少 2 个字符的说明。');return;}
  const body:Record<string,string|number|null>=action==='return'||action==='close'?{message:text}:{note:text};
  if(action!=='revoke')body.receipt_submitted_at=order.submitted_at||null;
  if(action==='confirm'){
   const cents=centsFromMoney(String(form.get('amount')||''));
   if(cents===null){setError('请输入实际到账人民币金额，最多两位小数。');return;}
   if(cents!==order.price_cents){setError('到账金额与订单金额不符，请联系读者核对。');return;}
   body.received_cents=cents;body.payment_reference=String(form.get('payment_reference')||'').trim();
  }
  setBusy(true);setError('');
  try{
   await api('/admin/orders/'+order.id+'/'+action,'POST',body);
   setDecision(null);notify(action==='confirm'?'已确认收款并开通权益。':'订单状态已更新。');await resource.refresh();onChange();
  }catch(error){setError((error as Error).message);}
  finally{setBusy(false);}
 };
 return <section className="rr-admin-vip" aria-labelledby="vip-admin-orders-title">
  <header><h2 id="vip-admin-orders-title">人工收款核验</h2><p>先核对实际到账记录，再发放权益。金额不符或凭证有误时，可退回读者补正。</p></header>
  {resource.error&&<p className="error" role="alert">{resource.error}</p>}
  <div className="rr-vip-admin-toolbar">
   <div role="group" aria-label="按订单状态筛选">{views.map(([key,label],index)=><button type="button" className="rr-button" key={key} aria-pressed={key===view} onClick={()=>{setView(key);setLimit(15);}}>{label} <small>{counts[index]}</small></button>)}</div>
   <label>查找订单<input type="search" value={query} onChange={event=>{setQuery(event.target.value);setLimit(15);}} placeholder="订单号、读者、流水号或套餐"/></label>
  </div>
  {resource.loading&&!resource.data?<Loading/>:filtered.length===0?<p className="rr-vip-admin-empty" role="status">{query?'未找到匹配订单。':'此状态下暂无订单。'}</p>:
   <ul className="rr-admin-vip-list">{filtered.slice(0,limit).map(order=><li key={order.id}>
    <article aria-label={'订单 '+order.id}>
     <header><div><h3>{order.plan_name||'VIP 会员'} · {money(order.price_cents)}</h3><span>{order.username||order.user_id} · {vipDate(order.created_at)}</span></div><OrderBadge order={order}/></header>
     <p className="fine muted">订单号 {order.id}</p>
     {order.reference&&<p>读者提交：{order.reference}</p>}
     {order.note&&<p className="rr-vip-reason">付款备注：{order.note}</p>}
     {order.review_message&&<p className="rr-vip-reason">给读者的说明：{order.review_message}</p>}
     {order.payment_reference&&<p className="fine">核销流水：{order.payment_reference} · {vipDate(order.confirmed_at)}</p>}
     {order.admin_note&&<p className="fine muted">内部记录：{order.admin_note}</p>}
     <OrderRefundSummary order={order}/>
     <div className="row wrap">
      {order.status==='submitted'&&<><button className="rr-button rr-primary" type="button" onClick={()=>choose(order,'confirm')}>核验并确认收款</button><button className="rr-button" type="button" onClick={()=>choose(order,'return')}>退回补正</button></>}
      {orderIsOpen(order)&&<button className="rr-button" type="button" onClick={()=>choose(order,'close')}>关闭订单</button>}
      {order.status==='paid'&&<button className="rr-button" type="button" onClick={()=>choose(order,'revoke')}>撤销该订单权益</button>}
      {order.confirmed_at&&(order.status==='paid'||order.status==='revoked')&&<button className="rr-button" type="button" onClick={()=>setRefundOrder(order)}>{(order.refunded_cents||0)>=order.price_cents?'查看退款记录':'退款记录 / 登记'}</button>}
     </div>
    </article>
   </li>)}</ul>}
  {filtered.length>limit&&<button type="button" className="rr-button" onClick={()=>setLimit(n=>n+15)}>显示更多订单</button>}
  {decision&&<Dialog className="rr-vip-checkout" title={actionCopy[decision.action].title} onClose={()=>{if(!busy)setDecision(null);}}>
   <p>{actionCopy[decision.action].description}</p>
   <p className="rr-checkout-hint">{decision.order.username} · {decision.order.plan_name} · 应付 <strong>{money(decision.order.price_cents)}</strong></p>
   <form className="web-settings-form" onSubmit={submit} onChange={()=>{if(error)setError('');}}>
    {decision.action==='confirm'&&<>
     <label>实际到账金额（元）<input name="amount" required inputMode="decimal" maxLength={14} placeholder="例如 19.90"/></label>
     <label>实际到账流水号<input name="payment_reference" required maxLength={500}/><small>请输入收款渠道记录的唯一流水号。</small></label>
    </>}
    <label>{['return','close'].includes(decision.action)?'给读者的说明':'内部核验依据 / 操作原因'}<textarea name="note" minLength={2} maxLength={['return','close'].includes(decision.action)?500:2000} rows={3} required/></label>
    {error&&<p className="error" role="alert">{error}</p>}
    <div className="row wrap"><button type="button" className="rr-button" disabled={busy} onClick={()=>setDecision(null)}>返回</button><button className="rr-button rr-primary" type="submit" disabled={busy}>{busy?'正在处理…':actionCopy[decision.action].title}</button></div>
   </form>
  </Dialog>}
  {refundOrder&&<AdminRefundDialog order={refundOrder} onClose={()=>setRefundOrder(null)} onRecorded={()=>{void resource.refresh();onChange();}}/>}
 </section>;
}
