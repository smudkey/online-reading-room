import {useSitePreferences} from '../sitePreferences';
import {useEffect,useId,useRef,useState,type FormEvent,type Ref} from 'react';
import {ArrowDown,MessageSquare} from 'lucide-react';
import {api,askConfirm} from '../api';
import './bookComments.css';

type Comment={id:string;text:string;author:string;created_at:string;edited_at:string|null;can_edit:boolean;can_delete:boolean};
type Page={items:Comment[];total:number;next_cursor:string|null};
const limit=1000;
const time=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});

function CommentForm({initial='',editing=false,disabled,onCancel,onSave}:{initial?:string;editing?:boolean;disabled:boolean;onCancel?:()=>void;onSave:(text:string)=>Promise<boolean>}){
 const {t}=useSitePreferences();
 const field=useId(),hint=useId(),[text,setText]=useState(initial);
 const value=text.trim(),length=Array.from(value).length,tooLong=length>limit;
 const save=async(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  if(disabled||!length||tooLong)return;
  if(await onSave(value)&&!editing)setText('');
 };
 return <form className="rr-comment-form" onSubmit={event=>void save(event)}>
  <label htmlFor={field}>{editing?t("编辑留言"):t("写留言")}</label>
  <textarea id={field} value={text} onChange={event=>setText(event.target.value)} readOnly={disabled}
   autoFocus={editing} maxLength={4000} rows={editing?3:4} aria-invalid={tooLong||undefined} aria-describedby={hint}
   placeholder={editing?undefined:t("分享你的读后感、推荐理由，或提出一个问题。")}/>
  <div className="rr-comment-form-foot">
   <span id={hint} className={tooLong?'rr-comment-error-text':''}>{tooLong?t("留言最多 1000 字。"):!editing?t("留言和用户名将在本书详情页公开显示。"):''} <span className="rr-comment-count">{length} / {limit}</span></span>
   <div>{editing&&<button type="button" className="rr-button" onClick={onCancel} disabled={disabled}>{t("取消")}</button>}<button type="submit" className="rr-button rr-primary" disabled={disabled||!length||tooLong||(editing&&value===initial)}>{editing?t("保存修改"):t("发表留言")}</button></div>
  </div>
 </form>;
}

export default function BookComments({bookId,loginHref,headingRef}:{bookId:string;loginHref?:string;headingRef:Ref<HTMLHeadingElement>}){
 const {t}=useSitePreferences();
 const [feed,setFeed]=useState<Page|null>(null),[pending,setPending]=useState(true);
 const [readError,setReadError]=useState(''),[writeError,setWriteError]=useState(''),[status,setStatus]=useState('');
 const [pageRequest,load]=useState<{before?:string}>({}),[working,setWorking]=useState(false),[editing,setEditing]=useState<string>();
 const actionLock=useRef(false),editButtons=useRef(new Map<string,HTMLButtonElement>());
 const section=useRef<HTMLElement>(null),heading=useId(),list=useId(),id=encodeURIComponent(bookId);
 const readingPath='/public/books/'+id+'/comments',writingPath='/books/'+id+'/comments';
 useEffect(()=>{
  let active=true;
  const {before}=pageRequest;
  const url=readingPath+(before?'?'+new URLSearchParams({before}):'');
  api<Page>(url).then(page=>{
   if(!active)return;
   setFeed(old=>before&&old?{...page,items:[...old.items,...page.items.filter(item=>!old.items.some(previous=>previous.id===item.id))]}:page);
  },error=>{if(active)setReadError(error.message);}).finally(()=>{if(active)setPending(false);});
  return()=>{active=false;};
 },[readingPath,pageRequest]);
 const read=(before?:string)=>{setReadError('');setPending(true);load({before});};
 const update=async(job:()=>Promise<void>)=>{
  if(actionLock.current)return false;
  actionLock.current=true;setWorking(true);setWriteError('');setStatus('');
  try{await job();return true;}catch(error){setWriteError((error as Error).message);return false;}
  finally{actionLock.current=false;setWorking(false);}
 };
 const finishEdit=(id:string)=>{setEditing(undefined);requestAnimationFrame(()=>editButtons.current.get(id)?.focus());};
 const publish=(text:string)=>update(async()=>{
  const saved=await api<Comment>(writingPath,'POST',{text});
  if(feed)setFeed(current=>current&&({...current,total:current.total+1,items:[saved,...current.items]}));
  else read();
  setStatus('留言已发表');
 });
 const saveEdit=(comment:Comment,text:string)=>update(async()=>{
  const saved=await api<Comment>(writingPath+'/'+comment.id,'PATCH',{text});
  setFeed(current=>current&&({...current,items:current.items.map(item=>item.id===saved.id?saved:item)}));
  finishEdit(comment.id);setStatus('留言已更新');
 });
 const remove=(comment:Comment)=>update(async()=>{
  if(!await askConfirm(comment.can_edit?'删除这条留言？删除后无法恢复。':'移除此读者的留言？此操作会记录到后台日志。'))return;
  await api<void>(writingPath+'/'+comment.id,'DELETE');
  setFeed(current=>current&&({...current,total:Math.max(0,current.total-1),items:current.items.filter(item=>item.id!==comment.id)}));
  if(editing===comment.id)setEditing(undefined);
  setStatus('留言已删除');
  section.current?.querySelector('h2')?.focus({preventScroll:true});
 });
 const disabled=working||pending;
 return <section ref={section} className="rr-comments" aria-labelledby={heading}>
  <header className="rr-comments-header"><h2 ref={headingRef} id={heading} tabIndex={-1}>{t("图书评论")}</h2>{feed&&<span>{feed.total.toLocaleString('zh-CN')} {t("条留言")}</span>}</header>
  {loginHref?<div className="rr-comment-login"><p>{t("登录后可以分享你的读书感想。")}</p><a className="rr-button" href={loginHref}>{t("登录后留言")}</a></div>:
   <CommentForm disabled={working||pending} onSave={publish}/>}
  <p className="rr-comment-status" role="status">{status}</p>
  {writeError&&<p className="rr-comment-error" role="alert">{writeError}</p>}
  <div id={list} aria-busy={pending}>
   {pending&&!feed&&<p className="rr-comment-empty" role="status">{t("正在加载留言…")}</p>}
   {!pending&&!readError&&feed?.total===0&&<div className="rr-comment-empty"><MessageSquare size={18} aria-hidden="true"/><p>{t("还没有留言，欢迎分享你对这本书的看法。")}</p></div>}
   {!!feed?.items.length&&<ol className="rr-comment-list" aria-label={t("图书留言")}>
    {feed.items.map(comment=><li key={comment.id}><article className="rr-comment-entry">
     <span className="rr-comment-avatar" aria-hidden="true">{Array.from(comment.author)[0]?.toLocaleUpperCase()}</span>
     <div className="rr-comment-content">
      <header><strong>{comment.author}</strong><time dateTime={comment.created_at}>{time.format(new Date(comment.created_at))}</time>{comment.edited_at&&<span>{t("已编辑")}</span>}</header>
      {editing===comment.id?<CommentForm key={comment.id} initial={comment.text} editing disabled={disabled} onCancel={()=>finishEdit(comment.id)} onSave={text=>saveEdit(comment,text)}/>:
       <p className="rr-comment-body" dir="auto">{comment.text}</p>}
      {!loginHref&&comment.can_delete&&editing!==comment.id&&<div className="rr-comment-actions">
       {comment.can_edit&&<button type="button" className="rr-link" disabled={disabled} ref={button=>{if(button)editButtons.current.set(comment.id,button);else editButtons.current.delete(comment.id);}} onClick={()=>{setWriteError('');setEditing(comment.id);}}>{t("编辑留言")}</button>}
       <button type="button" className="rr-link" disabled={disabled} onClick={()=>void remove(comment)}>{comment.can_edit?t("删除留言"):t("移除留言")}</button>
      </div>}
     </div>
    </article></li>)}
   </ol>}
  </div>
  {readError?<div className="rr-comment-error" role="alert"><p>{readError}</p><button className="rr-button" type="button" disabled={working} onClick={()=>read(pageRequest.before)}>{t("重新加载")}</button></div>:
   feed?.next_cursor&&<button className="rr-button rr-comments-more" type="button" disabled={disabled} aria-controls={list} onClick={()=>read(feed.next_cursor!)}><ArrowDown size={16} aria-hidden="true"/>{pending?t("正在加载…"):t("查看更早的留言")}</button>}
 </section>;
}
