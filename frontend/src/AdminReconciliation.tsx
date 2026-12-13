import {useState,type FormEvent} from 'react';
import {ArrowDownToLine,ChevronLeft,ChevronRight} from 'lucide-react';
import {Loading} from './components';
import {useVipResource} from './useVipResource';
import {money,vipDate,type Reconciliation} from './webTypes';

const PAGE_SIZE=25;
const MAX_EXPORT=10000;
const calendar=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
function shanghaiDay(date:Date){
 const parts=calendar.formatToParts(date);
 return ['year','month','day'].map(name=>parts.find(part=>part.type===name)?.value).join('-');
}
function recentPeriod(){
 const now=new Date();
 return {from:shanghaiDay(new Date(now.getTime()-29*86400000)),to:shanghaiDay(now)};
}

export default function AdminReconciliation({revision}:{revision:number}){
 const [period,setPeriod]=useState(recentPeriod);
 const [page,setPage]=useState(1);
 const params=new URLSearchParams(period);
 const offset=(page-1)*PAGE_SIZE;
 const {data,loading,error,refresh}=useVipResource<Reconciliation>('/admin/reconciliation?'+params+'&limit='+PAGE_SIZE+'&offset='+offset,revision);
 const apply=(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  const form=new FormData(event.currentTarget),next={from:String(form.get('from')||''),to:String(form.get('to')||'')};
  if(page===1&&next.from===period.from&&next.to===period.to){void refresh();return;}
  setPeriod(next);setPage(1);
 };
 const move=(next:number)=>{setPage(next);document.getElementById('rr-finance-results')?.focus();};
 return <section className="rr-admin-vip rr-finance" aria-labelledby="rr-finance-title">
  <header><h2 id="rr-finance-title">收退款对账</h2><p>汇总本站已核验的收款和已登记的退款。用渠道账单核对实际资金变动。</p></header>
  <form className="rr-finance-filter" onSubmit={apply} aria-label="按登记日期查看流水">
   <label>开始日期<input type="date" name="from" defaultValue={period.from} required/></label>
   <label>结束日期<input type="date" name="to" defaultValue={period.to} required/></label>
   <button className="rr-button rr-primary" type="submit" disabled={loading}>{loading?'正在查询…':'查询流水'}</button>
  </form>
  <p className="muted fine">按北京时间的登记日期统计，包含起止当天，单次最多 92 天。</p>
  {error&&<p className="error" role="alert">{error}</p>}
  {loading&&!data&&<Loading/>}
  {data&&<>
   <dl className="rr-finance-totals" aria-label="所选期间合计">
    <div><dt>核验收款</dt><dd>{money(data.totals.received_cents)}</dd><small>{data.totals.received_count.toLocaleString()} 笔</small></div>
    <div><dt>已登记退款</dt><dd>{money(data.totals.refunded_cents)}</dd><small>{data.totals.refund_count.toLocaleString()} 笔</small></div>
    <div><dt>登记净额</dt><dd>{money(data.totals.net_cents)}</dd><small>核验收款减已登记退款</small></div>
   </dl>
   <header className="rr-finance-results"><div><h3 id="rr-finance-results" tabIndex={-1}>{data.total.toLocaleString()} 笔流水</h3><span>{data.from} 至 {data.to}</span></div>
    {data.total>0&&data.total<=MAX_EXPORT&&<a className="rr-button" href={'/api/admin/reconciliation.csv?'+params}><ArrowDownToLine size={17} aria-hidden="true"/>导出 CSV</a>}
    {data.total>MAX_EXPORT&&<p className="fine muted">导出最多 10,000 笔，请缩小日期范围。</p>}
   </header>
   {data.rows.length===0?<p className="rr-vip-admin-empty" role="status">这个期间没有收退款记录。</p>:<ul className="rr-finance-events">
    {data.rows.map(row=><li key={row.kind+':'+row.event_id}>
     <span className="rr-finance-event-type" data-kind={row.kind}>{row.kind==='receipt'?'收款':'退款'}</span>
     <div><strong>{row.plan_name} · {row.username}</strong><small>{vipDate(row.recorded_at)}{row.reference?' · '+row.reference:''}</small>
      <a className="rr-link" href={'#/admin?tab=orders&order='+encodeURIComponent(row.order_id)}>查看订单 <ChevronRight size={15} aria-hidden="true"/></a></div>
     <strong className="rr-finance-amount">{row.kind==='receipt'?'+':'−'}{money(Math.abs(row.cents))}</strong>
    </li>)}
   </ul>}
   {data.total>PAGE_SIZE&&<nav className="rr-vip-ledger-pages" aria-label="对账流水分页">
    <button className="rr-button" type="button" disabled={page===1||loading} onClick={()=>move(page-1)}><ChevronLeft size={17} aria-hidden="true"/>上一页</button>
    <span>第 {page} / {Math.ceil(data.total/PAGE_SIZE)} 页</span>
    <button className="rr-button" type="button" disabled={offset+PAGE_SIZE>=data.total||loading} onClick={()=>move(page+1)}>下一页<ChevronRight size={17} aria-hidden="true"/></button>
   </nav>}
  </>}
 </section>;
}
