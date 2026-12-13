import {lazy,Suspense,useEffect,useMemo,useRef,useState} from 'react';
import {ArrowUp,ChevronLeft,ChevronRight,Trash2,Undo2,Upload} from 'lucide-react';
import {api,notify,type Book} from './api';
import {Cover,Dialog,Empty,Loading} from './components';
import AdminBookPolicy from './AdminBookPolicy';
import BookLinkImport from './BookLinkImport';
import BookRemovalAction from './BookRemovalAction';
import PublishAllDrafts from './PublishAllDrafts';
import {usePromotionRefresh} from './usePromotionRefresh';
import {bookViews,findAdminBooks,hasReadableVersion,matchesBookView,reviewIssues,type AdminBookView} from './adminPublicationModel';
import './adminBooks.css';

const BookCoverEditor=lazy(()=>import('./BookCoverEditor'));
const PAGE_SIZE=20;
type BatchAction='publish'|'withdraw'|'delete';
type Batch={books:Book[];action:BatchAction};
type BatchResult={changed:string[];unchanged:string[]};
const batchVerb={publish:'发布',withdraw:'撤回',delete:'删除'};

export default function AdminBooks({onChange,refreshKey}:{onChange:()=>void;refreshKey:number}){
 const [books,setBooks]=useState<Book[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[busy,setBusy]=useState('');
 const [view,setView]=useState<AdminBookView>('all'),[query,setQuery]=useState(''),[page,setPage]=useState(1);
 const [selected,setSelected]=useState(new Set<string>()),[batch,setBatch]=useState<Batch|null>(null),[batchError,setBatchError]=useState('');
 const [linkOpen,setLinkOpen]=useState(false),[review,setReview]=useState<{id:string}|null>(null),[coverBook,setCoverBook]=useState<Book|null>(null);
 const [publishAll,setPublishAll]=useState(false);
 const generation=useRef(0),mounted=useRef(false),selectPage=useRef<HTMLInputElement>(null);
 const load=async()=>{
  const request=++generation.current;
  const live=()=>mounted.current&&generation.current===request;
  setLoading(true);setError('');
  try{const items=await api<Book[]>('/admin/books');if(live())setBooks(items);}
  catch(e){if(live())setError((e as Error).message);}
  finally{if(live())setLoading(false);}
 };
 useEffect(()=>{mounted.current=true;void load();return()=>{mounted.current=false;generation.current++;};},[refreshKey]);
 usePromotionRefresh(books,load);
 const updateBook=(book:Book)=>setBooks(previous=>previous.some(item=>item.id===book.id)?previous.map(item=>item.id===book.id?book:item):[book,...previous]);
 const resetSelection=()=>setSelected(new Set());
 const viewCounts=useMemo(()=>bookViews.map(([key])=>books.filter(book=>matchesBookView(book,key)).length),[books]);
 const found=useMemo(()=>{
  const list=findAdminBooks(books,view,query);
  if(!review)return list;
  const at=list.findIndex(book=>book.id===review.id);
  return at>0?[list[at],...list.slice(0,at),...list.slice(at+1)]:list;
 },[books,view,query,review]);
 const pages=Math.max(1,Math.ceil(found.length/PAGE_SIZE)),current=Math.min(page,pages);
 const visible=found.slice((current-1)*PAGE_SIZE,current*PAGE_SIZE);
 const selectable=view==='draft'||view==='published';
 const eligible=selectable?visible:[];
 const picked=eligible.filter(book=>selected.has(book.id));
 const canPublish=picked.every(book=>hasReadableVersion(book)&&book.title.trim());
 const allSelected=eligible.length>0&&picked.length===eligible.length;
 useEffect(()=>{if(selectPage.current)selectPage.current.indeterminate=picked.length>0&&!allSelected;},[picked.length,allSelected]);
 const reviewBook=(book:Book)=>{
  setLinkOpen(false);setView(book.removed?'removed':'all');setQuery('');setPage(1);resetSelection();setReview({id:book.id});
  updateBook(book);void load();
  onChange();
 };
 const changeView=(next:AdminBookView)=>{setView(next);setPage(1);setReview(null);resetSelection();};
 const changePage=(next:number)=>{setPage(next);setReview(null);resetSelection();document.getElementById('rr-admin-results')?.focus();};
 const confirmBatch=(action:BatchAction,books=picked)=>{setBatchError('');setBatch({books,action});};
 const applyBatch=async()=>{
  if(!batch||busy)return;
  setBusy('batch');setBatchError('');
  try{
   const deleting=batch.action==='delete',book_ids=batch.books.map(book=>book.id);
   const result=await api<BatchResult>(deleting?'/admin/books/delete-drafts':'/admin/books/publication-batch','POST',
    deleting?{book_ids}:{book_ids,published:batch.action==='publish'});
   setBatch(null);resetSelection();await load();onChange();
   notify('已'+batchVerb[batch.action]+' '+result.changed.length+' 本图书'+(result.unchanged.length?'，'+result.unchanged.length+' 本状态已相同':''));
  }catch(e){setBatchError((e as Error).message);}
  finally{setBusy('');}
 };
 return <section className="rr-admin-books" aria-labelledby="rr-admin-books-title" aria-busy={loading}>
  <header className="rr-admin-book-header"><div><h2 id="rr-admin-books-title">图书发布</h2><p>导入文件，核对书目和阅读权限，准备好后发布。</p></div>
   <button className="rr-button rr-primary" disabled={!!busy} onClick={()=>setLinkOpen(true)}><Upload size={16} aria-hidden="true"/>导入图书</button>
  </header>
  <div className="rr-publication-tools">
   <div className="rr-publication-views" role="group" aria-label="图书发布状态">{bookViews.map(([key,label],index)=><button type="button" className="rr-button" key={key} aria-pressed={view===key} disabled={!!busy} onClick={()=>changeView(key)}>{label} <small>{viewCounts[index]}</small></button>)}</div>
   <label className="rr-publication-search">查找图书<input type="search" value={query} onChange={event=>{setQuery(event.target.value);setPage(1);setReview(null);resetSelection();}} placeholder="书名、作者、出版社、丛书或 ISBN"/></label>
  </div>
  {error&&<p className="connection-error" role="alert">{error}</p>}
  <div className="rr-publication-summary">
   <h3 id="rr-admin-results" tabIndex={-1} aria-live="polite">{found.length} 本图书</h3>
   {selectable&&<div className="rr-publication-selection">
    <label className="checkbox-row"><input ref={selectPage} type="checkbox" checked={allSelected} disabled={!eligible.length||!!busy||loading} onChange={()=>setSelected(allSelected?new Set():new Set(eligible.map(book=>book.id)))}/>选择本页</label>
    <span aria-live="polite">已选 {picked.length} 本</span>
    <button className={'rr-button'+(view==='draft'?' rr-primary':'')} type="button" disabled={!picked.length||!!busy||loading||(view==='draft'&&!canPublish)} onClick={()=>confirmBatch(view==='draft'?'publish':'withdraw')}>{view==='draft'?'批量发布':'批量撤回'}</button>
    {view==='draft'&&<button className="rr-button rr-draft-delete" type="button" disabled={!picked.length||!!busy||loading} onClick={()=>confirmBatch('delete')}><Trash2 size={16} aria-hidden="true"/>批量删除</button>}
    {view==='draft'&&<button className="rr-button" type="button" disabled={!!busy||loading||!viewCounts[1]} onClick={()=>setPublishAll(true)}>发布全部草稿</button>}
    {view==='draft'&&!canPublish&&<small>选中的部分草稿需要补全资料，暂不能批量发布。</small>}
   </div>}
  </div>
  {loading&&!books.length?<Loading/>:!found.length?<Empty title={query?'未找到匹配图书':books.length?'此状态下暂无图书':'还没有导入图书'}><p>{query?'试试缩短关键词，或切换图书状态。':books.length?'可切换到其他状态查看馆藏。':'上传本地文件，或使用链接和文件夹导入。'}</p></Empty>:
   <ul className="rr-publication-list">{visible.map(book=>{
    const issues=reviewIssues(book),canSelect=eligible.some(item=>item.id===book.id);
    return <li key={book.id} className={selectable?'is-selectable':undefined}>
     {selectable&&<input type="checkbox" aria-label={'选择《'+book.title+'》'} checked={canSelect&&selected.has(book.id)} disabled={!canSelect||!!busy||loading} onChange={()=>setSelected(before=>{const ids=new Set(before);if(ids.has(book.id))ids.delete(book.id);else ids.add(book.id);return ids;})}/>}
     <div className="rr-publication-cover"><Cover book={book}/></div>
     <div className="rr-publication-editor">
      <AdminBookPolicy book={book} review={review?.id===book.id?review:null} busy={!!busy} onCover={()=>setCoverBook(book)}
       onDelete={!book.removed&&!book.access?.published?()=>confirmBatch('delete',[book]):undefined}
       onUpdated={updated=>{updateBook(updated);onChange();}}/>
      {!book.removed&&issues.length>0&&<p className="rr-publication-issues">{issues.join(' · ')}</p>}
      {view==='removed'&&<BookRemovalAction ids={[book.id]} removed onDone={()=>{void load();onChange();}}/>}
     </div>
    </li>;
   })}</ul>}
  {pages>1&&<nav className="rr-publication-pages" aria-label="图书发布分页"><button className="rr-button" disabled={current===1||!!busy} onClick={()=>changePage(current-1)}><ChevronLeft size={17} aria-hidden="true"/>上一页</button><span>第 {current} / {pages} 页</span><button className="rr-button" disabled={current===pages||!!busy} onClick={()=>changePage(current+1)}>下一页<ChevronRight size={17} aria-hidden="true"/></button></nav>}
  {linkOpen&&<BookLinkImport onClose={()=>setLinkOpen(false)} onReview={reviewBook} onReviewId={async id=>reviewBook(await api<Book>('/books/'+encodeURIComponent(id)))} onRefresh={()=>{void load();onChange();}}/>}
  {coverBook&&<Suspense fallback={<Loading/>}><BookCoverEditor book={coverBook} onSaved={cover=>{updateBook({...coverBook,cover});setCoverBook(null);onChange();}} onClose={()=>setCoverBook(null)}/></Suspense>}
  {publishAll&&<PublishAllDrafts onClose={()=>setPublishAll(false)} onPublished={()=>{setPublishAll(false);resetSelection();void load();onChange();}}/>}
  {batch&&<Dialog className="rr-publication-dialog" title={'核对要'+batchVerb[batch.action]+(batch.action==='delete'?'的草稿':'的图书')} onClose={()=>{if(!busy)setBatch(null);}}>
   <p>{batch.action==='delete'?'删除后，草稿会进入「已移出」，未完成的图书处理任务会取消。原文件保留，如有需要可手动恢复。':batch.action==='publish'?'发布后，读者将能按各书现有权限访问。请确认已核对书目和授权范围。':'撤回后，图书将恢复为草稿，读者暂时无法访问。已有阅读记录和设置会保留。'}</p>
   <ul>{batch.books.map(book=><li key={book.id}><strong>{book.title}</strong><span className="web-badge">{book.access?.mode==='free'?(book.access.free_until?'限时免费':'免费'):'VIP'}</span></li>)}</ul>
   {batchError&&<p className="error" role="alert">{batchError}</p>}
   <div className="row wrap"><button type="button" className="rr-button" disabled={!!busy} onClick={()=>setBatch(null)}>返回</button><button type="button" className={batch.action==='delete'?'rr-button rr-draft-delete':'rr-button rr-primary'} disabled={!!busy} onClick={()=>void applyBatch()}>{batch.action==='delete'?<Trash2 size={16} aria-hidden="true"/>:batch.action==='publish'?<ArrowUp size={16} aria-hidden="true"/>:<Undo2 size={16} aria-hidden="true"/>}{busy?'正在处理…':'确认'+batchVerb[batch.action]+' '+batch.books.length+' 本'}</button></div>
  </Dialog>}
 </section>;
}
