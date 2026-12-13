import {useSitePreferences} from './sitePreferences';
import {useEffect,useRef,useState} from 'react';
import {ArrowRight,CalendarClock,Crown,RefreshCw} from 'lucide-react';
import {api,askConfirm,notify} from './api';
import {Dialog,Loading} from './components';
import MembershipFAQ from './MembershipFAQ';
import {MembershipOrderCard,OrderBadge,OrderRefundSummary} from './MembershipOrderCard';
import {MembershipIntro,MembershipPlans} from './portal/MembershipPlans';
import VipEntitlementHistory from './VipEntitlementHistory';
import {money,orderIsOpen,vipDate,vipDuration,type Order,type Plan,type VipOptions} from './webTypes';

const orderId=(id:string)=>'rr-vip-order-'+id;
const focus=(id:string)=>requestAnimationFrame(()=>document.getElementById(id)?.focus());

export default function WebMembership({hash,onChange}:{hash:string;onChange:()=>void}){
 const {t}=useSitePreferences();
 const [data,setData]=useState<VipOptions>(),[orders,setOrders]=useState<Order[]>([]);
 const [loadError,setLoadError]=useState(''),[failure,setFailure]=useState<{key:string;message:string}|null>(null),[busy,setBusy]=useState('');
 const [plan,setPlan]=useState<Plan|null>(null),[target,setTarget]=useState(''),[limit,setLimit]=useState(6);
 const [ledgerRevision,setLedgerRevision]=useState(0);
 const generation=useRef(0);
 const load=async()=>{
  const request=++generation.current;
  try{
   const [options,history]=await Promise.all([api<VipOptions>('/membership'),api<Order[]>('/orders')]);
   if(request!==generation.current)return false;
   setData(options);setOrders(history);setLoadError('');setLedgerRevision(value=>value+1);return true;
  }catch(error){if(request===generation.current)setLoadError((error as Error).message);return false;}
 };
 useEffect(()=>{
  const visible=()=>{if(document.visibilityState==='visible')void load();};
  void load();document.addEventListener('visibilitychange',visible);
  return()=>{generation.current++;document.removeEventListener('visibilitychange',visible);};
 },[]);
 const act=async(key:string,action:()=>Promise<unknown>)=>{
  if(busy)return false;
  setBusy(key);setFailure(null);
  try{await action();if(await load())onChange();return true;}
  catch(error){setFailure({key,message:(error as Error).message});return false;}
  finally{setBusy('');}
 };
 const loaded=Boolean(data);
 const params=new URLSearchParams(hash.split('?')[1]||''),tab=params.get('tab');
 const requestedOrder=params.get('order'),orderTab=tab==='orders',benefitTab=tab==='benefits';
 useEffect(()=>{
  if(loaded&&benefitTab){const frame=focus('rr-vip-entitlements-title');return()=>cancelAnimationFrame(frame);}
 },[loaded,benefitTab]);
 useEffect(()=>{
  if(!loaded||!orderTab)return;
  if(!requestedOrder){focus('rr-orders-heading');return;}
  const frame=requestAnimationFrame(()=>(document.getElementById(orderId(requestedOrder))||document.getElementById('rr-orders-heading'))?.focus());
  return()=>cancelAnimationFrame(frame);
 },[loaded,orderTab,requestedOrder]);
 useEffect(()=>{if(target&&orders.some(order=>order.id===target)){focus(orderId(target));setTarget('');}},[target,orders]);
 const checkout=async()=>{
  if(!plan)return;
  let created='';
  if(await act(plan.id,async()=>{
   const order=await api<Order>('/orders','POST',{plan_id:plan.id,expected_price_cents:plan.price_cents});created=order.id;
  })){setPlan(null);setTarget(created);notify('订单已创建，请按说明核对付款信息。');}
 };
 const submit=(order:Order,form:FormData)=>act(order.id,async()=>{
  await api('/orders/'+order.id+'/submit','POST',{reference:form.get('reference'),note:form.get('note')});
  notify('凭证已提交，等待管理员核验。');setTarget(order.id);
 });
 const cancel=async(order:Order)=>{
  if(!await askConfirm('确认关闭这笔未提交凭证的订单？如果已经转账，请提交凭证或联系管理员。'))return;
  if(await act(order.id,()=>api('/orders/'+order.id+'/cancel','POST')))focus('rr-orders-heading');
 };
 const state=data?.membership, open=orders.filter(orderIsOpen), history=orders.filter(order=>!orderIsOpen(order));
 const visibleHistory=history.slice(0,Math.max(limit,history.findIndex(order=>order.id===requestedOrder)+1));
 const blockReason=state?.lifetime?'你已开通终身 VIP，无需续费。':open.length?'请先处理现有订单，再选择新的套餐。':data&&!data.payment_ready?'书库尚未配置收款说明，暂不能创建订单。':undefined;
 const quote=plan&&data?.quotes[plan.id];
 const renewal=data?.renewal,canRenew=Boolean(data?.payment_ready&&data.plans.some(item=>item.enabled&&item.price_cents>0));
 return <section className="rr-wrap membership-page">
  <MembershipIntro>{state&&<div className="rr-membership-status">
   <span><Crown size={15} aria-hidden="true"/> {t("当前会员")}</span>
   <strong>{state.lifetime?t("终身 VIP"):state.active?t("VIP 生效中"):state.expires_at?t("VIP 已到期"):t("普通读者")}</strong>
   {state.expires_at&&!state.lifetime&&<span>{state.active?t("有效至"):t("已于")} {vipDate(state.expires_at)}{state.active?'':t(" 到期")}{t("（北京时间）")}</span>}
   <button className="rr-link" type="button" disabled={!!busy} onClick={()=>void act('refresh',async()=>{})}><RefreshCw size={15} aria-hidden="true"/>{busy==='refresh'?t("正在刷新…"):t("刷新状态")}</button>
  </div>}</MembershipIntro>
  {loadError&&<div className="connection-error" role="alert">{loadError}<button type="button" onClick={()=>void load()}>{t("重新加载")}</button></div>}
  {data&&<nav className="rr-vip-nav" aria-label={t("会员中心导航")}>
   <a href="#/membership" aria-current={!benefitTab&&!orderTab?'page':undefined}>{t("开通与续费")}</a>
   <a href="#/membership?tab=benefits" aria-current={benefitTab?'page':undefined}>{t("权益记录")}</a>
   <a href="#/membership?tab=orders" aria-current={orderTab?'location':undefined}>{t("我的订单")}</a>
  </nav>}
  {!data?!loadError&&<Loading/>:benefitTab?<VipEntitlementHistory revision={ledgerRevision}/>:<>
   {renewal&&(renewal.status==='expiring'||renewal.status==='expired')&&<aside className="rr-vip-renewal" aria-label={t("会员到期提示")}>
    <CalendarClock size={23} aria-hidden="true"/>
    <div><h2>{renewal.status==='expired'?t("VIP 已到期"):renewal.days_remaining===0?t("VIP 今天到期"):t("VIP 将在 ")+renewal.days_remaining+t(" 天后到期")}</h2>
     <p>{renewal.status==='expired'?t("免费图书仍可完整阅读，书单、笔记和进度均已保留。"):t("在到期前续费并完成核验，当前有效期会顺延。")}{!open.length&&!canRenew?t(" 套餐暂未开放购买。"):''}</p>
    </div>
    {open.length>0?<button type="button" className="rr-button" onClick={()=>focus(orderId(open[0].id))}>{t("处理现有订单")}</button>:
     canRenew?<button type="button" className="rr-button rr-primary" onClick={()=>focus('rr-plan-title')}>{t("查看续费套餐")} <ArrowRight size={16} aria-hidden="true"/></button>:
     <a className="rr-button" href="#/catalogue?access=free">{t("浏览免费图书")}</a>}
   </aside>}
   {open.length>0&&<section className="rr-vip-active" aria-labelledby="rr-vip-active-title"><h2 id="rr-vip-active-title">{t("待处理订单")}</h2>
    {open.map(order=><MembershipOrderCard key={order.id} headingId={orderId(order.id)} order={order} instructions={data.payment_instructions} busy={busy} error={failure?.key===order.id?failure.message:undefined} onSubmit={submit} onCancel={cancel}/>)}
   </section>}
   <MembershipPlans plans={data.plans} busy={busy} blockReason={blockReason} onChoose={next=>{setFailure(null);setPlan(next);}}/>
   <section className="rr-vip-history" aria-labelledby="rr-orders-heading">
    <header><h2 id="rr-orders-heading" tabIndex={-1}>{t("我的订单")}</h2>{open.length>0&&<button type="button" className="rr-link" onClick={()=>focus(orderId(open[0].id))}>{t("查看待处理订单")} <ArrowRight size={16} aria-hidden="true"/></button>}</header>
    {history.length===0?<p className="muted">{open.length?t("已结案的订单会显示在这里。"):t("还没有会员订单。")}</p>:<ul>
     {visibleHistory.map(order=><li key={order.id}><div>
      <h3 id={orderId(order.id)} tabIndex={-1}>{order.plan_name||t("VIP 会员")}</h3>
      <p>{vipDate(order.confirmed_at||order.reviewed_at||order.created_at)} {t("· 订单")} {order.id}</p>
      {order.review_message&&<p>{order.review_message}</p>}
      <OrderRefundSummary order={order}/>
     </div><div><OrderBadge order={order}/><strong>{order.refunded_cents?t("原实收 "):''}{money(order.price_cents)}</strong></div></li>)}
    </ul>}
    {history.length>visibleHistory.length&&<button type="button" className="rr-button" onClick={()=>setLimit(visibleHistory.length+6)}>{t("显示更多订单")}</button>}
   </section>
   <MembershipFAQ/>
  </>}
  {!benefitTab&&plan&&<Dialog className="rr-vip-checkout" title={t("核对会员订单")} onClose={()=>{if(!busy)setPlan(null);}}>
   <p>{t("创建订单不会扣款。确认后，可查看收款说明和凭证提交入口。")}</p>
   <dl><div><dt>{t("会员套餐")}</dt><dd>{plan.name} · {vipDuration(plan.months,plan.lifetime)}</dd></div>
    <div><dt>{t("订单金额")}</dt><dd><strong>{money(plan.price_cents)}</strong></dd></div>
    {quote&&<div><dt>{t("预计到期")}</dt><dd>{quote.expires_at?vipDate(quote.expires_at)+t("（北京时间）"):t("长期有效")}</dd></div>}
   </dl>
   <p className="muted fine">{t("实际日期以到账核验为准。有效会员按当前到期日顺延。")}</p>
   {failure?.key===plan.id&&<p className="error" role="alert">{failure.message}</p>}
   <div className="row wrap"><button type="button" className="rr-button" disabled={!!busy} onClick={()=>{setPlan(null);if(failure)void load();}}>{failure?t("返回并刷新"):t("返回")}</button><button type="button" className="rr-button rr-primary" disabled={!!busy} onClick={()=>void checkout()}>{busy?t("正在创建…"):t("确认创建订单")}</button></div>
  </Dialog>}
 </section>;
}
