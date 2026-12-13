import {useEffect,useState,type FormEvent} from 'react';
import {api} from './api';

type FolderJob={
 id:string;status:'scanning'|'importing'|'completed'|'failed'|'cancelled';stopping:boolean;total:number;processed:number;
 imported:number;duplicates:number;failed:number;current:string;message:string;warnings:string[];
 items:{name:string;status:'imported'|'duplicate'|'failed';message?:string;book_id?:string}[];
};
const endpoint='/admin/books/import-folder';
const active=(job:FolderJob|null)=>job?.status==='scanning'||job?.status==='importing';
const labels={scanning:'正在扫描文件夹',importing:'正在导入图书',completed:'扫描与导入结束',failed:'扫描未完成',cancelled:'导入已停止'};
const itemLabels={imported:'已导入',duplicate:'重复跳过',failed:'失败'};

export default function FolderLinkImport({onDone,onReview}:{onDone:()=>void;onReview:(id:string)=>Promise<void>}){
 const [job,setJob]=useState<FolderJob|null>(null),[checking,setChecking]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [filter,setFilter]=useState<'all'|'failed'>('all'),[reviewing,setReviewing]=useState(false);
 const watching=active(job)?job?.id:undefined;
 useEffect(()=>{
  let live=true;
  api<FolderJob|null>(endpoint).then(book=>{if(live)setJob(book);},err=>{if(live)setError(err.message);}).finally(()=>{if(live)setChecking(false);});
  return()=>{live=false;};
 },[]);
 useEffect(()=>{
  if(!watching)return;
  let live=true,timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{
   try{const state=await api<FolderJob>(endpoint+'/'+watching,'GET',undefined,{timeoutMs:10000});if(!live)return;setJob(state);setError('');if(!active(state))return;}
   catch(err){if(!live)return;setError((err as Error).message);if((err as {status?:number}).status===404){setJob(null);return;}}
   timer=setTimeout(()=>void poll(),1200);
  };
  timer=setTimeout(()=>void poll(),500);
  return()=>{live=false;clearTimeout(timer);};
 },[watching]);
 const start=async(e:FormEvent<HTMLFormElement>)=>{
  e.preventDefault();const f=new FormData(e.currentTarget);
  setBusy(true);setError('');
  try{setJob(await api<FolderJob>(endpoint,'POST',{url:String(f.get('url')||'').trim(),recursive:f.get('recursive')==='on'}));}
  catch(err){setError((err as Error).message);}
  finally{setBusy(false);}
 };
 const stop=async()=>{
  if(!job)return;
  setBusy(true);setError('');
  try{setJob(await api<FolderJob>(endpoint+'/'+job.id+'/stop','POST'));}
  catch(err){setError((err as Error).message);}
  finally{setBusy(false);}
 };
 const review=async(id:string)=>{
  setReviewing(true);
  try{await onReview(id);}
  catch(err){setError((err as Error).message);setReviewing(false);}
 };
 if(checking)return <p role="status">正在读取导入任务…</p>;
 if(!job)return <form className="web-settings-form" onSubmit={start}>
  <label>文件夹链接<input type="url" name="url" placeholder="https://example.com/books/" required maxLength={4096} autoComplete="off" spellCheck={false} readOnly={busy} aria-describedby="web-folder-hint"/></label>
  <p id="web-folder-hint" className="muted">使用无需登录、打开后能直接看到文件列表的网页链接。支持 PDF、EPUB、TXT、Markdown，每批最多 100 本。新书以免费阅读草稿导入，可改为 VIP。</p>
  <label className="checkbox-row"><input type="checkbox" name="recursive" defaultChecked/>包含子文件夹</label>
  {error&&<p className="error" role="alert">{error}</p>}
  <button className="primary" disabled={busy}>{busy?'正在启动…':'扫描并导入'}</button>
 </form>;
 return <section className="web-folder-report" aria-label="文件夹导入进度">
  <div role="status"><h3>{labels[job.status]}</h3>
   {job.current&&<p className="muted">{job.current}</p>}
   {job.status==='scanning'&&<p className="muted">正在查找支持的图书文件。关闭此窗口后任务会继续。</p>}
   {job.total>0&&<p>已处理 {job.processed} / {job.total} 本 · 新增 {job.imported} · 跳过 {job.duplicates} · 失败 {job.failed}</p>}
   {job.message&&<p>{job.message}</p>}
  </div>
  {job.total>0&&<progress value={job.processed} max={job.total} aria-label="已处理图书"/>}
  {job.warnings.length>0&&<details><summary>扫描提醒（{job.warnings.length}）</summary><ul>{job.warnings.map((w,i)=><li key={i}>{w}</li>)}</ul></details>}
  {!!job.items.length&&<details open={job.status!=='scanning'&&!active(job)}><summary>文件明细（{job.items.length}）</summary>
   {job.failed>0&&<div className="rr-folder-filters" role="group" aria-label="筛选导入结果">
    <button type="button" aria-pressed={filter==='all'} onClick={()=>setFilter('all')}>全部</button><button type="button" aria-pressed={filter==='failed'} onClick={()=>setFilter('failed')}>仅失败 · {job.failed}</button>
   </div>}
   <ul className="rr-import-items">{job.items.filter(item=>filter==='all'||item.status==='failed').map((item,i)=><li key={i}>
    <strong>{item.name}</strong><span className="rr-import-status" data-status={item.status}>{itemLabels[item.status]}</span>
    {item.book_id&&<button type="button" className="rr-button" disabled={reviewing} onClick={()=>void review(item.book_id!)}>核对</button>}
    {item.message&&<small className="rr-import-item-detail">{item.message}</small>}</li>)}</ul>
  </details>}
  {error&&<p className="error" role="alert">{error}</p>}
  <div className="row wrap">
   {active(job)?<button type="button" disabled={busy||job.stopping} onClick={()=>void stop()}>{job.stopping?'正在停止…':'停止后续导入'}</button>:
    <><button type="button" onClick={()=>{setJob(null);setError('');setFilter('all');}}>导入其他文件夹</button><button type="button" className="primary" onClick={onDone}>返回图书管理</button></>}
  </div>
 </section>;
}
