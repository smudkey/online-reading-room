import {useState} from 'react';
import {Check,Copy} from 'lucide-react';
import {money,orderLabel,refundLabel,vipDate,vipDuration,type Order} from './webTypes';

export function OrderBadge({order}:{order:Order}){
 return <span className="web-badge rr-order-badge" data-status={order.status}>{orderLabel(order.status)}</span>;
}

export function OrderRefundSummary({order}:{order:Order}){
  if(!order.refunded_cents)return null;
  return <p className="rr-order-refund-note"><strong>{refundLabel(order)}</strong> {money(order.refunded_cents)}
   <span> · 净实收 {money(order.price_cents-order.refunded_cents)}</span>
   {order.last_refund_at&&<small>最近登记 {vipDate(order.last_refund_at)}</small>}</p>;
}

export function MembershipOrderCard({order,headingId,instructions,busy,error,onSubmit,onCancel}:{
 order:Order;headingId:string;instructions:string;busy:string;error?:string;
 onSubmit:(order:Order,form:FormData)=>Promise<boolean>;onCancel:(order:Order)=>Promise<void>;
}){
 const [copied,setCopied]=useState(false);
 const pending=order.status==='pending', correction=order.status==='needs_action', canSubmit=pending||correction;
 return <article className="rr-vip-order" aria-labelledby={headingId}>
  <header><div><h3 id={headingId} tabIndex={-1}>{order.plan_name||'VIP 会员'}</h3><span>{vipDuration(order.months,order.lifetime)}</span></div>
   <div><OrderBadge order={order}/><strong>{money(order.price_cents)}</strong></div></header>
  <div className="rr-vip-order-id"><span>订单号 <code>{order.id}</code></span><button type="button" className="rr-link" onClick={async()=>{try{await navigator.clipboard.writeText(order.id);setCopied(true);}catch{const range=document.createRange(),code=document.getElementById(headingId)?.closest('article')?.querySelector('code');if(code){range.selectNodeContents(code);getSelection()?.removeAllRanges();getSelection()?.addRange(range);}}}}>{copied?<Check size={15} aria-hidden="true"/>:<Copy size={15} aria-hidden="true"/>}{copied?'已复制':'复制订单号'}</button></div>
  <ol className="rr-order-progress" aria-label="订单进度">
   <li>订单已创建</li><li aria-current={canSubmit?'step':undefined}>{correction?'补充凭证':'提交凭证'}</li><li aria-current={order.status==='submitted'?'step':undefined}>到账核验</li>
  </ol>
  {correction&&<div className="rr-checkout-hint"><strong>需要补充凭证</strong><p>{order.review_message}</p><p>如果已转账，只需更新凭证，无需再次付款。</p></div>}
  {pending&&<div className="rr-payment-in-order">
   <h4>收款说明</h4><p>{instructions||'收款说明暂不可用。联系管理员核对后再付款。已付款的读者仍可提交凭证。'}</p>
   {instructions&&<small>请核对收款方和订单金额。已转账可直接填写下面的凭证。</small>}
  </div>}
  {error&&<p className="error" role="alert">{error}</p>}
  {canSubmit?<form key={order.status} className="rr-vip-receipt" onSubmit={event=>{event.preventDefault();void onSubmit(order,new FormData(event.currentTarget));}}>
   <label>交易参考号<input name="reference" required maxLength={500} defaultValue={order.reference||''} placeholder="支付流水号或转账参考号"/></label>
   <label>付款备注 <small>选填</small><textarea name="note" rows={2} maxLength={2000} defaultValue={order.note||''} placeholder="例如付款时间或核对所需的信息"/></label>
   <div className="row wrap"><button type="submit" className="rr-button rr-primary" disabled={!!busy}>{busy===order.id?'正在提交…':correction?'重新提交凭证':'提交收款凭证'}</button>
    {pending&&<button className="rr-button" type="button" disabled={!!busy} onClick={()=>void onCancel(order)}>取消未付款订单</button>}</div>
  </form>:<div className="rr-vip-verifying"><strong>凭证已提交，请等待管理员核验到账。</strong>
   <p>{vipDate(order.submitted_at)}{order.reference?' · 交易参考号 '+order.reference:''}</p>
   <p>信息有误时联系管理员退回补正。请勿重复转账。</p></div>}
  {!pending&&instructions&&<details className="rr-payment-in-order rr-vip-contact"><summary>查看收款与联系说明</summary><p>{instructions}</p></details>}
 </article>;
}
