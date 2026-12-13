import {useState,type FormEvent} from 'react';
import {api,notify} from './api';
import {Dialog,Loading} from './components';
import {RequestError} from './request';
import {useVipResource} from './useVipResource';
import {centsFromMoney,money,vipDate,type AdminRefundLedger,type Order} from './webTypes';

export default function AdminRefundDialog({order,onClose,onRecorded}:{order:Order;onClose:()=>void;onRecorded:()=>void}){
 const route='/admin/orders/'+order.id+'/refunds';
 const {data,loading,error:loadError,refresh}=useVipResource<AdminRefundLedger>(route,0);
 const [amount,setAmount]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[stale,setStale]=useState(false),[formVersion,resetForm]=useState(0);
 const cents=centsFromMoney(amount),revoke=!!data&&cents===data.remaining_cents&&data.order_status==='paid';
 const submit=async(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  if(!data||busy||stale||loading||loadError)return;
  if(cents===null||cents>data.remaining_cents){setError('请输入有效退款金额，不能超过剩余可退金额。');return;}
  const form=new FormData(event.currentTarget);
  setBusy(true);setError('');
  try{
   await api(route,'POST',{amount_cents:cents,refund_reference:form.get('reference'),note:form.get('note'),expected_refunded_cents:data.refunded_cents});
   notify('已登记退款。');setAmount('');resetForm(n=>n+1);await refresh();onRecorded();
  }catch(e){setError((e as Error).message);setStale(e instanceof RequestError&&e.status===409);}
  finally{setBusy(false);}
 };
 return <Dialog className="rr-vip-checkout rr-refund-dialog" title="退款记录与登记" onClose={()=>{if(!busy)onClose();}}>
  <p>{order.username} · {order.plan_name}<small className="rr-refund-order-id">订单 {order.id}</small></p>
  {data&&<dl className="rr-finance-totals" aria-label="订单款项">
   <div><dt>核验实收</dt><dd>{money(data.price_cents)}</dd></div>
   <div><dt>已登记退款</dt><dd>{money(data.refunded_cents)}</dd></div>
   <div><dt>剩余可退</dt><dd>{money(data.remaining_cents)}</dd></div>
  </dl>}
  {loading&&!data&&<Loading/>}
  {loadError&&<><p className="error" role="alert">{loadError}</p><button type="button" className="rr-button" disabled={busy||loading} onClick={()=>void refresh()}>重新核对退款金额</button></>}
  {data&&data.remaining_cents>0&&<form key={formVersion} className="web-settings-form rr-refund-form" onSubmit={submit}>
   <p className="rr-checkout-hint">请在收款渠道完成退款后再登记。{revoke?'本次登记后累计全额退款，将撤销这笔订单发放的权益。':'部分退款保留订单权益；累计全额退款只撤销本订单权益。'}</p>
   <div className="rr-refund-amount"><label>退款金额（元）<input name="amount" inputMode="decimal" maxLength={14} required value={amount} onChange={event=>setAmount(event.target.value)} placeholder="例如 5.00"/></label>
    <button type="button" className="rr-link rr-refund-fill" disabled={busy||loading} onClick={()=>setAmount((data.remaining_cents/100).toFixed(2))}>填入剩余可退金额</button></div>
   <label>渠道退款凭证号<input name="reference" required maxLength={300} placeholder="填写实际退款交易编号"/></label>
   <label>内部退款依据<textarea name="note" rows={2} minLength={2} maxLength={2000} required/></label>
   {error&&<p className="error" role="alert">{error}</p>}
   <div className="row wrap"><button className="rr-button rr-primary" type="submit" disabled={busy||stale||loading||!!loadError}>{busy?'正在登记…':'确认登记退款'}</button>
    {stale&&<button type="button" className="rr-button" disabled={busy||loading} onClick={()=>{setError('');setStale(false);void refresh();}}>重新核对退款金额</button>}</div>
  </form>}
  {data&&<section className="rr-refund-items" aria-label="已登记退款">
   <h3>已登记退款</h3>
   {!data.refunds.length?<p className="muted fine">此订单还没有退款记录。</p>:<ul>{data.refunds.map(item=><li key={item.id}>
    <div><strong>{money(item.amount_cents)}</strong><small>{vipDate(item.recorded_at)} · {item.refund_reference}</small></div><p>{item.note}</p>
   </li>)}</ul>}
  </section>}
 </Dialog>;
}
