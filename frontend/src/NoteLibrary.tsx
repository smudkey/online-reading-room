import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {ArrowLeft,BookOpen,ChevronRight,NotebookPen,Search} from 'lucide-react';
import {groupNoteBooks,noteBookHref,noteKind,titleMatches,type NoteBookRecord,type NoteBookRow} from './noteBooks';
import './note-library.css';

const dates=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'short',day:'numeric'});
const dateLabel=(value?:string)=>value&&Number.isFinite(Date.parse(value))?dates.format(new Date(value)):'';
const place=(note:NoteBookRecord)=>note.kind!=='book'&&note.page?`原第 ${note.page} 页 / 节`:'';
const description=(note:NoteBookRecord)=>note.note?.trim()||note.quote?.trim()||noteKind(note.kind);

export default function NoteLibrary<T extends NoteBookRecord>({rows,hash,base,loading=false,error,onRetry,exportActions,noteActions}: {
 rows:readonly NoteBookRow<T>[];hash:string;base:string;loading?:boolean;error?:string;onRetry?:()=>void;
 exportActions?:(rows:readonly NoteBookRow<T>[])=>ReactNode;noteActions?:(row:NoteBookRow<T>)=>ReactNode;
}){
 const [query,setQuery]=useState(''),[content,setContent]=useState(''),[kind,setKind]=useState('all'),[limit,setLimit]=useState(24);
 const params=new URLSearchParams(hash.split('?')[1]||''),bookKey=params.get('book'),noteId=params.get('note');
 const groups=useMemo(()=>groupNoteBooks(rows),[rows]);
 const book=bookKey?groups.find(group=>group.key===bookKey):noteId?groups.find(group=>group.rows.some(row=>row.note.id===noteId)):undefined;
 const detail=noteId?book?.rows.find(row=>row.note.id===noteId):undefined;
 const found=groups.filter(group=>titleMatches(group.title,query));
 const noteQuery=content.trim().toLocaleLowerCase();
 const records=book?.rows.filter(({note})=>(!noteQuery||`${note.quote??''} ${note.note??''}`.toLocaleLowerCase().includes(noteQuery))&&(
  kind==='all'||kind==='important'&&note.important||kind==='annotation'&&!!note.note||kind==='book'&&note.kind==='book'))??[];
 const heading=useRef<HTMLHeadingElement>(null),last=useRef(hash);
 useEffect(()=>{
  if(last.current!==hash){last.current=hash;window.scrollTo(0,0);heading.current?.focus({preventScroll:true});}
 },[hash]);
 useEffect(()=>{setContent('');setKind('all');setLimit(24);},[book?.key]);
 const home=noteBookHref(base);
 const reset=()=>{setLimit(24);};
 if(loading&&!rows.length)return <p className="notebook-status" role="status">正在加载笔记…</p>;
 if(error&&!rows.length)return <div className="notebook-status"><p role="alert">{error}</p>{onRetry&&<button onClick={onRetry}>重试</button>}</div>;
 const back=(label:string,href:string)=><a className="notebook-back" href={href}><ArrowLeft size={17} aria-hidden="true"/>{label}</a>;
 const more=(count:number)=>count>limit&&<button className="notebook-more" onClick={()=>setLimit(value=>value+24)}>查看更多</button>;
 const title=(label:string)=><h2 ref={heading} tabIndex={-1}>{label}</h2>;
 const empty=(text:string,help?:string)=><div className="notebook-status"><NotebookPen size={26} aria-hidden="true"/><strong>{text}</strong>{help&&<p>{help}</p>}</div>;
 const meta=(note:NoteBookRecord)=>[noteKind(note.kind),place(note),dateLabel(note.updated)].filter(Boolean).join(' · ');
 return <section className="notebook" aria-label="按图书浏览笔记">
  {error&&<p className="error" role="alert">{error}</p>}
  {detail?<>
   {back('返回本书笔记',noteBookHref(base,book!.key))}
   <article className="notebook-detail" aria-label="笔记详情">
    <p className="notebook-book-label">{book!.title}</p>
    {title('笔记详情')}
    <p className="notebook-meta">{meta(detail.note)}{!!detail.note.important&&<span className="notebook-important">重点</span>}</p>
    {detail.note.quote&&<section><h3>原文摘录</h3><blockquote>{detail.note.quote}</blockquote></section>}
    <section><h3>我的注释</h3><p className="notebook-body">{detail.note.note||'尚未添加个人注释。'}</p></section>
    <div className="notebook-actions">{detail.sourceHref&&<a className="notebook-source" href={detail.sourceHref}>回到原文</a>}{noteActions?.(detail)}</div>
   </article>
  </>:book?<>
   {back('返回笔记书目',home)}
   <div className="notebook-heading"><div>{title(book.title)}<p>{book.author?`${book.author} · `:''}{book.rows.length} 条笔记</p></div></div>
   {noteId&&<p className="notebook-notice" role="status">这条笔记已不可用。</p>}
   <div className="notebook-tools">
    <label className="notebook-search"><Search size={17} aria-hidden="true"/><input type="search" aria-label="搜索本书笔记" placeholder="搜索本书笔记" value={content} onChange={event=>{setContent(event.target.value);reset();}}/></label>
    <select aria-label="笔记类型" value={kind} onChange={event=>{setKind(event.target.value);reset();}}><option value="all">全部类型</option><option value="annotation">有注释</option><option value="important">重点笔记</option><option value="book">整书备注</option></select>
    {exportActions?.(records)}
   </div>
   {records.length?<ul className="notebook-list" aria-label="本书笔记列表">{records.slice(0,limit).map(({note})=><li key={note.id}>
    <a className="notebook-row notebook-note-row" href={noteBookHref(base,book.key,note.id)}>
     <span><span className="notebook-preview">{description(note)}</span><small>{meta(note)}{note.important?' · 重点':''}</small></span><ChevronRight size={17} aria-hidden="true"/>
    </a></li>)}</ul>:empty('没有找到符合条件的笔记')}
   {more(records.length)}
  </>:<>
   <div className="notebook-heading"><div>{title('笔记书目')}<p>{groups.length} 本图书有笔记</p></div></div>
   {(bookKey||noteId)&&<p className="notebook-notice" role="status">原笔记或图书已不可用，请从书目重新选择。</p>}
   <div className="notebook-tools">
    <label className="notebook-search"><Search size={17} aria-hidden="true"/><input type="search" aria-label="搜索图书名称" placeholder="按图书名称搜索" value={query} onChange={event=>{setQuery(event.target.value);reset();}}/></label>
    {exportActions?.(found.flatMap(group=>group.rows))}
   </div>
   {found.length?<ul className="notebook-list" aria-label="有笔记的图书">{found.slice(0,limit).map(group=><li key={group.key}>
    <a className="notebook-row notebook-book-row" href={noteBookHref(base,group.key)}>
     <span className="notebook-icon"><BookOpen size={19} aria-hidden="true"/></span>
     <span><strong>{group.title}</strong><small>{[group.author,dateLabel(group.rows[0].note.updated)].filter(Boolean).join(' · ')}</small></span>
     <span className="notebook-count">{group.rows.length} 条</span><ChevronRight size={17} aria-hidden="true"/>
    </a></li>)}</ul>:empty(groups.length?'没有找到匹配的图书':'还没有笔记',groups.length?'可以试试缩短书名关键词。':'阅读时添加划线、备注或书签后，相关图书就会出现在这里。')}
   {more(found.length)}
  </>}
 </section>;
}
