import {useMemo,useRef,useState,type FormEvent} from 'react';
import {BookOpenCheck,Inbox} from 'lucide-react';
import {api,notify,type Book} from '../api';
import {Dialog,Loading} from '../components';
import {useWebResource} from '../useWebResource';
import {canDecide,requestDate,RequestHeader,requestLabels,RequestPages,type BookRequest,type RequestResults,type RequestStatus} from './BookRequests';
import './bookRequests.css';

type AdminRequest=BookRequest&{username:string;revision:number};
const endpoint='/admin/book-requests',pageSize=15;
const states=[['pending','待处理'],['planned','已采纳'],['added','已收录'],['declined','暂不收录'],['withdrawn','已撤回'],['all','全部']] as const;
type QueueStatus=RequestStatus|'all';
type Decision='planned'|'added'|'declined';

export default function AdminBookRequests({books,revision}:{books:Book[];revision:number}){
 const [status,setStatus]=useState<QueueStatus>('pending'),[page,setPage]=useState(1),[editing,setEditing]=useState<AdminRequest>();
 const queue=useWebResource<RequestResults<AdminRequest>>(endpoint+'?status='+status+'&limit='+pageSize+'&offset='+((page-1)*pageSize),revision);
 const afterSave=()=>{setEditing(undefined);if(page>1)setPage(1);else void queue.refresh();};
 return <section className="rr-admin-requests" aria-labelledby="rr-admin-requests-title">
  <header className="rr-request-section-head">
   <div><h2 id="rr-admin-requests-title">馆藏推荐</h2><p>先核对是否已有合适版本。图书发布后，可以关联给推荐的读者。</p></div>
   <a className="rr-button" href="#/admin">管理图书发布 <BookOpenCheck size={17} aria-hidden="true"/></a>
  </header>
  <label className="rr-request-queue-filter">处理状态<select value={status} onChange={event=>{setStatus(event.target.value as QueueStatus);setPage(1);}}>{states.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
  {queue.loading&&!queue.data?<Loading/>:queue.error?<div role="alert"><p className="error">{queue.error.message}</p><button className="rr-button" type="button" onClick={()=>void queue.refresh()}>重新加载</button></div>:queue.data&&<>
   {queue.data.items.length>0?<ul className="rr-request-rows" aria-label="馆藏推荐列表">{queue.data.items.map(item=><li key={item.id}>
    <RequestHeader item={item}/>
    <p className="rr-request-meta">来自 {item.username} · {requestDate(item.created_at)}</p>
    {item.note&&<p className="rr-request-note">{item.note}</p>}
    {item.reply&&<div className="rr-request-reply"><strong>给读者的回复</strong><p>{item.reply}</p></div>}
    {item.book_id&&<a className="rr-link" href={'#/book/'+encodeURIComponent(item.book_id)}>关联图书：{item.book_title||item.title}</a>}
    {canDecide(item)&&<button className="rr-button" type="button" aria-label={'处理推荐：'+item.title} onClick={()=>setEditing(item)}>处理推荐</button>}
   </li>)}</ul>:<div className="rr-empty rr-request-empty"><Inbox size={28} aria-hidden="true"/><h3>此状态下暂无推荐</h3><p>读者提交后，会出现在「待处理」队列中。</p></div>}
   <RequestPages total={queue.data.total} page={page} size={pageSize} onPage={setPage}/>
  </>}
  {editing&&<DecisionEditor item={editing} books={books} onClose={()=>setEditing(undefined)} onSaved={afterSave}/>}
 </section>;
}

function DecisionEditor({item,books,onClose,onSaved}:{item:AdminRequest;books:Book[];onClose:()=>void;onSaved:()=>void}){
 const [decision,setDecision]=useState<Decision>('planned'),[reply,setReply]=useState(item.reply),[query,setQuery]=useState(item.isbn||item.title.replace(/^《|》$/g,'')),[chosen,setChosen]=useState<Book>(),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const lock=useRef(false);
 const q=query.trim().toLocaleLowerCase();
 const results=useMemo(()=>!q?[]:books.filter(book=>book.access?.published&&!book.removed&&[book.title,book.author,book.isbn].some(value=>value?.toLocaleLowerCase().includes(q))).slice(0,8),[books,q]);
 const save=async(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  if(lock.current)return;
  if(decision==='added'&&!chosen){setError('请选择要关联的已发布图书。');return;}
  if(decision==='declined'&&!reply.trim()){setError('请填写暂不收录的原因。');return;}
  lock.current=true;setBusy(true);setError('');
  try{
   await api(endpoint+'/'+item.id,'PATCH',{status:decision,reply,revision:item.revision,...(decision==='added'?{book_id:chosen?.id}:{})});
   notify('已更新推荐：'+requestLabels[decision]);onSaved();
  }catch(error){setError((error as Error).message);}
  finally{lock.current=false;setBusy(false);}
 };
 return <Dialog title="处理馆藏推荐" onClose={()=>{if(!lock.current)onClose();}}>
  <form className="rr-request-form" onSubmit={save}>
   <RequestHeader item={item}/>
   <fieldset disabled={busy}>
    <label>处理结果<select value={decision} onChange={event=>{setDecision(event.target.value as Decision);setError('');}}>
     <option value="planned">已采纳：准备核对或补充馆藏</option><option value="added">已收录：关联已发布图书</option><option value="declined">暂不收录</option>
    </select></label>
    {decision==='added'&&<div className="rr-request-matcher">
     {chosen?<div className="rr-request-matched"><span>已选择：<strong>{chosen.title}</strong></span><button className="rr-button" type="button" onClick={()=>setChosen(undefined)}>重新选择</button></div>:<>
      <label>查找已发布图书<input type="search" value={query} maxLength={160} onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{if(event.key==='Enter')event.preventDefault();}} placeholder="输入书名、作者或 ISBN"/></label>
      {results.length>0?<ul className="rr-request-matches" aria-label="可关联的图书">{results.map(book=><li key={book.id}><span>{book.title}{book.author&&<small>{book.author}</small>}</span><button type="button" className="rr-button" aria-label={'关联：'+book.title} onClick={()=>setChosen(book)}>选择</button></li>)}</ul>:
       <p>没有匹配的已发布图书。试试缩短关键词，或先在「图书发布」中完成发布。</p>}
     </>}
    </div>}
    <label>给读者的回复{decision==='declined'?'（必填）':''}<textarea required={decision==='declined'} rows={3} maxLength={600} value={reply} onChange={event=>setReply(event.target.value)} placeholder="说明结果，或告知接下来会如何处理"/></label>
   </fieldset>
   {error&&<p className="error" role="alert">{error}</p>}
   <div className="rr-request-actions"><button type="button" className="rr-button" disabled={busy} onClick={onClose}>取消</button><button type="submit" className="rr-button rr-primary" disabled={busy||decision==='added'&&!chosen}>{busy?'正在保存…':'保存处理结果'}</button></div>
  </form>
 </Dialog>;
}
