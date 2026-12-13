import {useSitePreferences} from '../sitePreferences';
import {useRef,useState,type FormEvent} from 'react';
import {ArrowRight,BookOpen,ClipboardList,Plus} from 'lucide-react';
import {api,askConfirm} from '../api';
import {catalogueHref} from '../catalogueModel';
import {Loading} from '../components';
import {useWebResource} from '../useWebResource';
import PageIntro from './PageIntro';
import './bookRequests.css';

export const personalRequests='/me/book-requests';
export const requestLabels={pending:'待处理',planned:'已采纳',added:'已收录',declined:'暂不收录',withdrawn:'已撤回'};
export type RequestStatus=keyof typeof requestLabels;
export type BookRequest={id:string;title:string;author:string;isbn:string;note:string;reply:string;status:RequestStatus;created_at:string;updated_at:string;book_id:string|null;book_title:string|null};
export type RequestResults<T=BookRequest>={items:T[];total:number};
export const canDecide=(item:BookRequest)=>item.status==='pending'||item.status==='planned';

const dates=new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeZone:'Asia/Shanghai'});
export const requestDate=(value:string)=>dates.format(new Date(value));

export function RequestHeader({item}: {item:BookRequest}){
 const {t}=useSitePreferences();
 const facts=[item.author,item.isbn?'ISBN '+item.isbn:''].filter(Boolean).join(' · ');
 return <header className="rr-request-row-head">
  <div><h3>{item.title}</h3>{facts&&<p>{facts}</p>}</div>
  <span className="rr-request-state" data-state={item.status}>{t(requestLabels[item.status])}</span>
 </header>;
}
export function RequestPages({page,size,total,onPage}:{page:number;size:number;total:number;onPage:(page:number)=>void}){
 const {t}=useSitePreferences();
 const last=Math.max(1,Math.ceil(total/size));
 return last>1||page>1?<nav className="rr-request-pages" aria-label={t("推荐记录分页")}>
  <button type="button" className="rr-button" disabled={page<=1} onClick={()=>onPage(Math.min(page-1,last))}>{t("上一页")}</button>
  <span>{t("第 {page} / {total} 页",{page:Math.min(page,last),total:last})}</span>
  <button type="button" className="rr-button" disabled={page>=last} onClick={()=>onPage(page+1)}>{t("下一页")}</button>
 </nav>:null;
}

export default function BookRequests({hash,guest=false}:{hash:string;guest?:boolean}){
 const {t}=useSitePreferences();
 const seed=(new URLSearchParams(hash.split('?')[1]||'').get('title')||'').slice(0,160);
 return <div className="rr-wrap rr-request-page">
  <PageIntro title={t("推荐馆藏")} description={t("没找到想读的书？告诉我们书名和版本，提交后可在这里查看处理进度。")} actions={<a className="rr-button" href={catalogueHref({q:seed,sort:seed?'relevance':'recent'})}>{t("返回找书")} <ArrowRight size={17} aria-hidden="true"/></a>}/>
  {guest?<section className="rr-request-panel rr-request-guest"><BookOpen size={27} aria-hidden="true"/><div><h2>{t("登录后推荐图书")}</h2><p>{t("推荐内容和处理回复只对你和管理员可见。提交后可以随时查看是否收录。")}</p></div><a className="rr-button rr-primary" href={'#/login?next='+encodeURIComponent(hash)}>{t("登录后推荐")} <ArrowRight size={16} aria-hidden="true"/></a></section>:
   <ReaderRequests key={seed} seed={seed}/>}
 </div>;
}

const pageSize=10;
function ReaderRequests({seed}:{seed:string}){
 const {t}=useSitePreferences();
 const [page,setPage]=useState(1),[revision,setRevision]=useState(0),[confirmation,setConfirmation]=useState(''),[withdrawId,setWithdrawId]=useState(''),[withdrawError,setWithdrawError]=useState('');
 const lock=useRef(false);
 const requests=useWebResource<RequestResults>(personalRequests+'?limit='+pageSize+'&offset='+((page-1)*pageSize),revision);
 const reload=()=>{setPage(1);setRevision(n=>n+1);};
 const withdraw=async(item:BookRequest)=>{
  if(lock.current)return;
  lock.current=true;
  try{
   if(!await askConfirm('撤回后，管理员将不再处理这条推荐。确定撤回吗？'))return;
   setWithdrawId(item.id);setWithdrawError('');setConfirmation('');
   await api(personalRequests+'/'+item.id+'/withdraw','POST');
   setConfirmation('已撤回《'+item.title+'》的推荐。');reload();
  }catch(error){setWithdrawError((error as Error).message);void requests.refresh();}
  finally{lock.current=false;setWithdrawId('');}
 };
 return <div className="rr-request-grid">
  <RequestForm seed={seed} onSubmitted={title=>{setConfirmation('已提交《'+title+'》的推荐。');reload();}}/>
  <section className="rr-request-history" aria-labelledby="rr-request-history-heading">
   <header className="rr-request-section-head"><div><h2 id="rr-request-history-heading">{t("我的推荐")}</h2><p>{t("查看提交记录、馆藏链接和管理员回复。")}</p></div>{requests.data&&<span>{requests.data.total} {t("条")}</span>}</header>
   <div role="status" className="rr-request-status">{confirmation}</div>
   {withdrawError&&<p className="error" role="alert">{withdrawError}</p>}
   {requests.loading&&!requests.data?<Loading/>:requests.error?<div role="alert"><p className="error">{requests.error.message}</p><button className="rr-button" type="button" onClick={()=>void requests.refresh()}>{t("重新加载")}</button></div>:!requests.data?.total?
    <div className="rr-empty rr-request-empty"><ClipboardList size={28} aria-hidden="true"/><h3>{t("还没有推荐记录")}</h3><p>{t("提交后的处理进度会显示在这里。")}</p></div>:
    <><ul className="rr-request-rows" aria-label={t("我的推荐记录")}>{requests.data.items.map(item=><li key={item.id}>
     <RequestHeader item={item}/>
     <p className="rr-request-meta">{t("提交于")} {requestDate(item.created_at)}{item.updated_at!==item.created_at?t(" · 更新于 ")+requestDate(item.updated_at):''}</p>
     {item.note&&<details className="rr-request-note"><summary>{t("查看我的补充说明")}</summary><p>{item.note}</p></details>}
     {item.reply&&<div className="rr-request-reply"><strong>{t("管理员回复")}</strong><p>{item.reply}</p></div>}
     {item.book_id?<a className="rr-button" href={'#/book/'+encodeURIComponent(item.book_id)}>{t("查看馆藏图书")} <ArrowRight size={16} aria-hidden="true"/></a>:
      item.status==='added'?<p className="rr-request-meta">{t("关联图书当前不可浏览。")}</p>:
      canDecide(item)&&<button type="button" className="rr-button" disabled={!!withdrawId} onClick={()=>void withdraw(item)}>{withdrawId===item.id?t("正在撤回…"):t("撤回推荐")}</button>}
    </li>)}</ul><RequestPages total={requests.data.total} page={page} size={pageSize} onPage={setPage}/></>}
  </section>
 </div>;
}

function RequestForm({seed,onSubmitted}:{seed:string;onSubmitted:(title:string)=>void}){
 const {t}=useSitePreferences();
 const [title,setTitle]=useState(seed),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const lock=useRef(false);
 const submit=async(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  if(lock.current)return;
  if(!title.trim()){setError('请填写书名。');return;}
  const form=event.currentTarget,fields=Object.fromEntries(new FormData(form));
  lock.current=true;setBusy(true);setError('');
  try{
   const result=await api<BookRequest>(personalRequests,'POST',fields);
   form.reset();setTitle('');onSubmitted(result.title);
  }catch(error){setError((error as Error).message);}
  finally{lock.current=false;setBusy(false);}
 };
 return <form className="rr-request-panel rr-request-form" onSubmit={submit}>
  <h2>{t("推荐一本书")}</h2>
  <p>{t("作者和 ISBN 有助于确认版次，清楚的书名也可以提交。")}</p>
  <fieldset disabled={busy}>
   <label>{t("书名（必填）")}<input name="title" value={title} onChange={event=>setTitle(event.target.value)} maxLength={160} required autoComplete="off" placeholder={t("输入书名")}/></label>
   <label>{t("作者")}<input name="author" maxLength={120} autoComplete="off" placeholder={t("选填")}/></label>
   <label>ISBN<input name="isbn" maxLength={40} autoComplete="off" placeholder={t("选填，10 或 13 位")}/></label>
   <label>{t("补充说明")}<textarea name="note" maxLength={600} rows={3} placeholder={t("选填，例如出版社或希望收录的版本")}/></label>
  </fieldset>
  {error&&<p className="error" role="alert">{error}</p>}
  <button className="rr-button rr-primary" type="submit" disabled={busy}><Plus size={18} aria-hidden="true"/>{busy?t("正在提交…"):t("提交推荐")}</button>
  <p className="rr-request-meta">{t("推荐只对你和管理员可见。提交不代表一定收录。")}</p>
 </form>;
}
