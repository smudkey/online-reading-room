import {useSitePreferences} from '../sitePreferences';
import {useMemo,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,BookOpen,Link2,ListPlus} from 'lucide-react';
import {api,type Book,type Shelf} from '../api';
import {bookHref,readableVersion} from '../catalogueModel';
import {RequestError} from '../request';
import {collectionHref,collectionIndexHref,collectionPage,type CollectionDetail,type CollectionIndex} from '../readingCollections';
import {useWebResource} from '../useWebResource';
import {AccessTag,BookFinishedMark,canRestartFinishedBook,PortalCover,readLabel,type BookActions} from './BookPresentation';
import PageIntro from './PageIntro';
import './collections.css';

const pageSize=12;
type Props={books:Book[];hash:string;id?:string;guest?:boolean;onRead:BookActions['onRead'];onCopied?:()=>void};

function Covers({books,guest}:{books:Book[];guest:boolean}){
 return <div className="rr-list-covers" aria-hidden="true" data-count={books.length}>
  {books.length?books.slice(0,3).map(book=><PortalCover key={book.id} book={book} guest={guest}/>):<BookOpen size={34} strokeWidth={1.4}/>}
 </div>;
}
function CollectionLoading(){
 const {t}=useSitePreferences();return <div className="rr-list-loading" role="status"><span>{t("正在加载书单…")}</span><div aria-hidden="true"/><div aria-hidden="true"/></div>;}
export default function Collections({id,...props}:Props){
 return id?<ListDetail key={id} id={id} {...props}/>:<ListIndex hash={props.hash} books={props.books} guest={!!props.guest}/>;
}
function ListIndex({hash,books,guest}:{hash:string;books:Book[];guest:boolean}){
 const {t}=useSitePreferences();
 const page=collectionPage(hash),offset=(page-1)*pageSize;
 const {data,error,loading,refresh}=useWebResource<CollectionIndex>('/public/collections?limit='+pageSize+'&offset='+offset);
 const catalog=useMemo(()=>new Map(books.map(book=>[book.id,book])),[books]);
 return <div className="rr-wrap rr-collections">
  <PageIntro title={t("精选书单")} description={t("按一份导读，从第一本读起。")} actions={<a className="rr-button" href="#/topics">{t("浏览全部主题")} <ArrowRight size={17} aria-hidden="true"/></a>}/>
  {loading&&!data?<CollectionLoading/>:error?<div className="rr-empty" role="alert"><h2>{t("书单暂时无法加载")}</h2><p>{error.message}</p><button className="rr-button" onClick={()=>void refresh()}>{t("重试")}</button></div>:
   !data?.total?<div className="rr-empty rr-lists-empty"><BookOpen size={28} aria-hidden="true"/><h2>{t("暂无公开书单")}</h2><p>{t("可以先从已有专题中挑一本开始读。")}</p><a className="rr-button" href="#/topics">{t("查看阅读专题")} <ArrowRight size={17} aria-hidden="true"/></a></div>:
   !data.items.length?<div className="rr-empty"><h2>{t("这一页没有书单")}</h2><a className="rr-button" href={collectionIndexHref(Math.ceil(data.total/pageSize))}>{t("前往最后一页")}</a></div>:
   <><p className="rr-list-total">{data.total.toLocaleString('zh-CN')} {t("份公开书单")}</p><ul className="rr-list-index" aria-label={t("公开书单")}>
    {data.items.map(list=><li key={list.id}><a href={collectionHref(list.id)}>
     <Covers books={list.preview_book_ids.flatMap(id=>catalog.has(id)?[catalog.get(id)!]:[])} guest={guest}/>
     <div className="rr-list-index-copy"><h2>{list.title}</h2><span>{list.book_count} {t("本图书")}</span>{list.description&&<p>{list.description}</p>}</div>
     <ArrowRight className="rr-list-index-arrow" size={21} aria-hidden="true"/>
    </a></li>)}
   </ul>{data.total>pageSize&&<nav className="rr-list-pages" aria-label={t("书单分页")}>
    {page>1&&<a className="rr-button" href={collectionIndexHref(page-1)}><ArrowLeft size={16}/>{t("上一页")}</a>}
    <span>{t("第 {page} / {total} 页",{page,total:Math.ceil(data.total/pageSize)})}</span>
    {offset+pageSize<data.total&&<a className="rr-button" href={collectionIndexHref(page+1)}>{t("下一页")}<ArrowRight size={16}/></a>}
   </nav>}</>}
 </div>;
}

function ListDetail({id,books,guest=false,onRead,onCopied}:Omit<Props,'id'|'hash'>&{id:string}){
 const {t}=useSitePreferences();
 const {data,error,loading,refresh}=useWebResource<CollectionDetail>('/public/collections/'+encodeURIComponent(id));
 const [busy,setBusy]=useState(false),[copied,setCopied]=useState<Shelf>(),[status,setStatus]=useState(''),[fallback,setFallback]=useState(false),[actionError,setActionError]=useState('');
 const lock=useRef(false),shareField=useRef<HTMLInputElement>(null);
 const catalog=useMemo(()=>new Map(books.map(book=>[book.id,book])),[books]);
 const entries=data?.items.flatMap(item=>{const book=catalog.get(item.book_id);return book?[{book,note:item.note}]:[];})??[];
 const canCopy=!!data&&entries.length>0&&entries.length===data.items.length;
 const href=collectionHref(id),url=new URL(window.location.href);url.search='';url.hash=href;
 const share=async()=>{
  try{await navigator.clipboard.writeText(url.href);setStatus('书单链接已复制');}
  catch{setFallback(true);setStatus('链接已选中，可手动复制');requestAnimationFrame(()=>{shareField.current?.focus();shareField.current?.select();});}
 };
 const duplicate=async()=>{
  if(!data||!canCopy||lock.current||copied)return;
  lock.current=true;setBusy(true);setStatus('');setActionError('');
  try{
   const shelf=await api<Shelf>('/shelves','POST',{name:data.title,book_ids:entries.map(({book})=>book.id)});
   setCopied(shelf);setStatus('已复制到我的书单');onCopied?.();
  }catch(error){setActionError((error as Error).message);}
  finally{lock.current=false;setBusy(false);}
 };
 return <div className="rr-wrap rr-collections">
  <a className="rr-link rr-back" href="#/collections"><ArrowLeft size={17} aria-hidden="true"/>{t("返回精选书单")}</a>
  {loading&&!data?<CollectionLoading/>:error||!data?<div className="rr-empty" role="alert">
   <h1>{error instanceof RequestError&&error.status===404?t("书单暂未开放"):t("书单暂时无法加载")}</h1>
   <p>{error?.message||t("书单可能已撤回。")}</p><a className="rr-button" href="#/collections">{t("返回精选书单")}</a>
   {error&&(!(error instanceof RequestError)||error.status!==404)&&<button className="rr-button" onClick={()=>void refresh()}>{t("重试")}</button>}
  </div>:<>
   <header className="rr-list-detail-hero">
    <div><h1>{data.title}</h1><p className="rr-list-total">{data.items.length} {t("本图书 · 按导读顺序")}</p>
     {data.description&&<p className="rr-list-intro">{data.description}</p>}
     <div className="rr-list-actions">
      {guest?<a className="rr-button rr-primary" href={'#/login?next='+encodeURIComponent(href.slice(1))}><ListPlus size={18} aria-hidden="true"/>{t("登录后复制书单")}</a>:
       copied?<a className="rr-button rr-primary" href={'#/library/'+encodeURIComponent(copied.id)}>{t("打开我的书单")}<ArrowRight size={17}/></a>:
       <button className="rr-button rr-primary" type="button" disabled={busy||!canCopy} onClick={()=>void duplicate()}><ListPlus size={18} aria-hidden="true"/>{busy?t("正在复制…"):t("复制到我的书单")}</button>}
      <button className="rr-button" type="button" onClick={()=>void share()}><Link2 size={17} aria-hidden="true"/>{t("复制分享链接")}</button>
     </div>
     {fallback&&<input className="rr-list-share-field" ref={shareField} value={url.href} readOnly aria-label={t("书单分享链接")} onFocus={event=>event.currentTarget.select()}/>}
     <p className="rr-list-status" role="status">{t(status)}</p>
     {actionError&&<p className="error" role="alert">{actionError}</p>}
    </div>
    <Covers books={entries.slice(0,3).map(({book})=>book)} guest={guest}/>
   </header>
   <section aria-labelledby="rr-list-order-title" className="rr-list-order">
    <h2 id="rr-list-order-title">{t("阅读顺序")}</h2>
    {!canCopy&&<p className="muted" role="status">{t("部分图书资料尚未同步。如未自动更新，请刷新页面。")}</p>}
    {entries.length?<ol>{entries.map(({book,note},index)=>{
     const version=readableVersion(book);
     return <li key={book.id}>
      <span className="rr-list-position" aria-hidden="true">{String(index+1).padStart(2,'0')}</span>
      <div className="rr-list-row-cover"><PortalCover book={book} guest={guest}/></div>
      <div className="rr-list-row-copy">
       <div className="rr-book-meta"><AccessTag book={book}/>{!guest&&book.status==='finished'&&<BookFinishedMark/>}</div>
       <h3><a href={bookHref(book,href)}>{book.title}</a></h3>
       {book.author&&<span>{book.author}</span>}{note&&<p>{note}</p>}
      </div>
      {version?<button className="rr-button rr-list-read" type="button" onClick={()=>onRead(book,version.id,canRestartFinishedBook(book,guest))}>{t(readLabel(book,guest))}<ArrowRight size={16} aria-hidden="true"/></button>:
       <span className="rr-list-read rr-unavailable">{t("暂无可读版本")}</span>}
     </li>;
    })}</ol>:null}
   </section>
  </>}
 </div>;
}
