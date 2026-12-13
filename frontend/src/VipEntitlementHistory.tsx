import {useRef,useState} from 'react';
import {ArrowRight,ChevronLeft,ChevronRight} from 'lucide-react';
import {Loading} from './components';
import {useVipResource} from './useVipResource';
import VipGrantPeriod,{VipGrantStatus} from './VipGrantPeriod';
import {vipDuration,type VipLedger} from './webTypes';

const PAGE_SIZE=8;
export default function VipEntitlementHistory({revision}:{revision:number}){
 const [page,setPage]=useState(1);
 const heading=useRef<HTMLHeadingElement>(null);
 const offset=(page-1)*PAGE_SIZE;
 const {data,error,loading,refresh}=useVipResource<VipLedger>('/membership/entitlements?limit='+PAGE_SIZE+'&offset='+offset,revision);
 const goPage=(next:number)=>{setPage(next);heading.current?.focus();};
 return <section className="rr-vip-entitlements" aria-labelledby="rr-vip-entitlements-title">
  <header>
   <div><h2 id="rr-vip-entitlements-title" tabIndex={-1} ref={heading}>我的权益记录</h2><p>查看每笔订单开通或赠送的权益。时间按北京时间显示，续费或撤销后会重新计算。</p></div>
   {data&&<span className="web-badge">{data.total.toLocaleString()} 条记录</span>}
  </header>
  {error&&<div className="connection-error" role="alert">{error}<button type="button" onClick={()=>void refresh()}>重新加载</button></div>}
  {loading&&!data?<Loading/>:data?.grants.length?<ul className="rr-entitlement-list">{data.grants.map(grant=><li key={grant.id}>
   <article><header><div><h3>{grant.source==='manual'?'管理员赠送':grant.plan_name||'订单开通'}</h3>
    <span>{grant.source==='order'?'付费开通 · ':''}{vipDuration(grant.months,grant.lifetime)}</span></div><VipGrantStatus grant={grant}/></header>
    <VipGrantPeriod grant={grant}/>
    {grant.order_id&&<a className="rr-link" href={'#/membership?tab=orders&order='+encodeURIComponent(grant.order_id)}>查看对应订单 <ArrowRight size={15} aria-hidden="true"/></a>}
   </article>
  </li>)}</ul>:data&&<div className="rr-empty"><h3>暂无会员权益记录</h3><p>订单确认开通或收到赠送后，权益会显示在这里。</p><a className="rr-button" href="#/membership">查看会员套餐</a></div>}
  {data&&data.total>PAGE_SIZE&&<nav className="rr-vip-ledger-pages" aria-label="权益记录分页">
   <button type="button" className="rr-button" disabled={page===1||loading} onClick={()=>goPage(page-1)}><ChevronLeft size={16} aria-hidden="true"/>上一页</button>
   <span aria-live="polite">第 {page} / {Math.ceil(data.total/PAGE_SIZE)} 页</span>
   <button type="button" className="rr-button" disabled={offset+PAGE_SIZE>=data.total||loading} onClick={()=>goPage(page+1)}>下一页<ChevronRight size={16} aria-hidden="true"/></button>
  </nav>}
 </section>;
}
