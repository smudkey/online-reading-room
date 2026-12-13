import {useState} from 'react';
import {ArrowUpRight} from 'lucide-react';
import {go} from '../api';
import {Loading} from '../components';
import LocalBookImport from '../LocalBookImport';
import {useVipResource} from '../useVipResource';

type SourceFile={name:string;bytes:number;format:string;supported:boolean};
type Source={label:string;url:string;captured_at:string;files:SourceFile[]};
const pageSize=24;

export default function AdminFnSource({revision,onChange}:{revision:number;onChange:()=>void}){
 const result=useVipResource<Source|null>('/admin/sources/fn-share',revision);
 const [query,setQuery]=useState(''),[page,setPage]=useState(1),[busy,setBusy]=useState(false);
 const source=result.data;
 const openBooks=()=>{onChange();go('/admin');};
 if(result.error)return <p role="alert" className="error">{result.error}</p>;
 if(result.loading&&!source)return <Loading/>;
 if(!source)return <p>尚未接入飞牛分享。</p>;
 const matches=source.files.filter(file=>file.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
 const pages=Math.max(1,Math.ceil(matches.length/pageSize)),current=Math.min(page,pages);
 const date=new Date(source.captured_at);
 const captured=Number.isNaN(date.getTime())?'时间未知':new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Shanghai'}).format(date);
 return <section className="rr-admin-vip">
  <header><h2>飞牛分享 · {source.label}</h2><p>仅管理员可见。以下为目录快照，原文件仍在飞牛 NAS。上传后进入发布工作台，只有具备在线展示和传播授权的书才可发布。</p></header>
  <div className="row wrap">
   <a className="rr-button rr-primary" href={source.url} target="_blank" rel="noopener noreferrer">在飞牛打开分享 <ArrowUpRight size={16}/></a>
   <span>{source.files.length} 个文件 · {source.files.filter(file=>file.supported).length} 个支持导入 · 快照 {captured}</span>
  </div>
  <label>查找来源文件 <input type="search" value={query} onChange={event=>{setQuery(event.target.value);setPage(1);}} placeholder="输入书名或文件名"/></label>
  <ul className="rr-import-items">{matches.slice((current-1)*pageSize,current*pageSize).map((file,index)=>
   <li key={file.name+'-'+index}><strong>{file.name}</strong><span>{file.format.toUpperCase()} · {(file.bytes/1024/1024).toFixed(1)} MB</span>{!file.supported&&<small>当前格式或大小不支持导入</small>}</li>)}</ul>
  {!matches.length&&<p>未找到匹配的文件。</p>}
  {matches.length>pageSize&&<div className="row wrap" aria-label="飞牛书源分页">
   <button type="button" className="rr-button" disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button>
   <span>第 {current} / {pages} 页 · {matches.length} 个结果</span>
   <button type="button" className="rr-button" disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button>
  </div>}
  <h3>导入为图书草稿</h3>
  <p>从飞牛下载选定的文件，再上传到这里。重复文件不会创建新书目。</p>
  <LocalBookImport busy={busy} onBusy={setBusy} onDone={openBooks} onReview={openBooks} maxFiles={500}/>
 </section>;
}
