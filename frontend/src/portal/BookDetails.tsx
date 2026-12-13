import {useSitePreferences} from '../sitePreferences';
import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {ArrowLeft,ArrowRight,Bookmark,BookOpen,Copy,FolderPlus,Link2,LockKeyhole,MessageSquare} from 'lucide-react';
import type {Book} from '../api';
import {authorCredits,bookHref,catalogueBack,catalogueHref,formatLabel,isDeskListHref,readableVersion,relatedBooks} from '../catalogueModel';
import {homeShelfHref,homeShelfState,isHomeShelfHref} from '../homeShelfModel';
import {deskHref,deskTab} from '../readingDeskModel';
import {AccessTag,BookFinishedMark,bookFormats,canRestartFinishedBook,PortalCover,readLabel,type BookActions} from './BookPresentation';
import ReadLaterButton from './ReadLaterButton';
import BookComments from './BookComments';
import {isCollectionDetailHref} from '../readingCollections';
import {publicPortalHref} from '../publicRoutes';
import {promotionDate} from '../bookPromotion';

function Fact({label,children}:{label:string;children:ReactNode}){return <div><dt>{label}</dt><dd>{children}</dd></div>;}
function AuthorLinks({names}:{names:string[]}){
 return names.map((name,index)=><span key={name}>{index>0?'、':''}<a className="rr-meta-link" href={catalogueHref({author:name})}>{name}</a></span>);
}
function ShareBook({book}:{book:Book}){
 const {t}=useSitePreferences();
 const [message,setMessage]=useState(''),input=useRef<HTMLInputElement>(null);
 const url=new URL(publicPortalHref(bookHref(book)),window.location.origin);
 const copy=async()=>{
  try{await navigator.clipboard.writeText(url.href);setMessage('已复制图书链接');}
  catch{input.current?.focus();input.current?.select();setMessage('链接已选中，可手动复制');}
 };
 return <details className="rr-share-book"><summary><Link2 size={17} aria-hidden="true"/>{t("分享图书")}</summary><div>
  <input ref={input} value={url.href} aria-label={t("图书分享链接")} readOnly onFocus={event=>event.currentTarget.select()}/>
  <button className="rr-button" type="button" onClick={()=>void copy()}><Copy size={16}/>{t("复制链接")}</button>
 </div><p role="status">{message}</p></details>;
}
export default function BookDetails({book,books,hash,guest=false,onState,onRead,onAdd,onFavorite,onLater}:{book:Book;books:Book[];hash:string;guest?:boolean;onState?:(book:Book,patch:{status:string})=>void}&BookActions){
 const {t,locale}=useSitePreferences();
 const [selected,setSelected]=useState<string>();
 const version=readableVersion(book,selected),access=book.access,vip=access?.mode==='vip',trial=vip&&(guest||!access.can_read_full);
 const terms=version?.format.toLowerCase()==='pdf' ? t("前 {count} 页",{count:access?.preview_pages??0}) : t("前 {count} 个字符",{count:access?.preview_chars??0});
 const params=new URLSearchParams(hash.split('?')[1]||''),shelf=params.get('shelf');
 const source=params.get('from')||'',fromDesk=isDeskListHref(source),fromCollection=isCollectionDetailHref(source),fromHome=isHomeShelfHref(source);
 const back=fromCollection?source:fromDesk?deskHref(deskTab(source)):fromHome?homeShelfHref({...homeShelfState(source),atShelf:true}):catalogueBack(hash);
 const related=useMemo(()=>relatedBooks(book,books),[book,books]);
 const authors=authorCredits(book.author);
 const restart=canRestartFinishedBook(book,guest);
 const comments=!!access?.published&&!book.removed,commentHeading=useRef<HTMLHeadingElement>(null);
 const openComments=()=>{commentHeading.current?.scrollIntoView({block:'start'});commentHeading.current?.focus({preventScroll:true});};
 const jumpToComments=params.get('section')==='comments',loginParams=new URLSearchParams(params);
 loginParams.set('section','comments');
 const loginHref=guest?'#/login?next='+encodeURIComponent(hash.split('?')[0]+'?'+loginParams):undefined;
 useEffect(()=>{if(jumpToComments&&!guest&&comments)openComments();},[jumpToComments,guest,comments]);
 return <div className="rr-wrap rr-detail">
  <a className="rr-link rr-back" href={shelf?'#/library/'+encodeURIComponent(shelf):back}><ArrowLeft size={17} aria-hidden="true"/>{shelf||fromCollection?t("返回书单"):fromDesk?t("返回我的阅读"):fromHome?t("返回首页书架"):back.includes('?')?t("返回筛选结果"):t("返回找书")}</a>
  <article className="rr-detail-hero">
   <div className="rr-detail-cover"><PortalCover book={book} guest={guest}/></div>
   <div className="rr-detail-copy">
    <div className="rr-book-meta"><AccessTag book={book}/><span>{bookFormats(book).map(formatLabel).join(' / ')||t("未标注格式")}</span>{!guest&&book.status==='finished'&&<BookFinishedMark/>}</div>
    <h1>{book.title}</h1>
    <p className="rr-detail-byline"><AuthorLinks names={authors}/>{authors.length>0&&(book.publisher||book.year)?' / ':''}{[book.publisher,book.year].filter(Boolean).join(' / ')}{!authors.length&&!book.publisher&&!book.year?t("馆藏图书"):''}</p>
    {book.series?.trim()&&<a className="rr-detail-series" href={catalogueHref({series:book.series.trim()})}>{t("丛书：")}{book.series.trim()}<ArrowRight size={14} aria-hidden="true"/></a>}
    {book.tags.length>0&&<div className="rr-detail-tags">{book.tags.map(tag=><a href={catalogueHref({category:tag})} key={tag}>{tag}</a>)}</div>}
    {book.versions.length>1&&version&&<label className="rr-select-version">{t("阅读版本")}<select value={version.id} onChange={event=>setSelected(event.target.value)}>{book.versions.map(v=><option disabled={!v.available} key={v.id} value={v.id}>{v.format.toUpperCase()}{v.available?(v.pages?' / '+v.pages+t(" 页"):''):t(" / 准备中")}</option>)}</select></label>}
    <div className="rr-detail-actions">
     <button className="rr-button rr-primary" disabled={!version} onClick={()=>version&&onRead(book,version.id,restart)}><BookOpen size={19}/>{version?readLabel(book,guest):t("暂无可读版本")}</button>
     {!guest&&<><ReadLaterButton book={book} onToggle={onLater}/><button className="rr-button" onClick={()=>onAdd(book)}><FolderPlus size={18}/>{t("加入书单")}</button><button className="rr-button" aria-pressed={book.favorite} onClick={()=>onFavorite(book)}><Bookmark size={18} fill={book.favorite?'currentColor':'none'}/>{book.favorite?t("已收藏"):t("收藏")}</button></>}
    </div>
    {access?.mode==='free'&&access.free_until&&<p className="rr-trial">{t('限时免费至 {time}（北京时间），到期后恢复 VIP 阅读。',{time:promotionDate(access.free_until,locale)})}</p>}
    {trial&&version&&<p className="rr-trial"><LockKeyhole size={17}/><span>{guest?t("登录后可试读"):t("可试读")}{terms}。<a href="#/membership">{t("了解 VIP 权益")}</a></span></p>}
    {!guest&&onState&&<label className="rr-reading-state">{t("阅读状态")}<select value={book.status||'to_read'} onChange={event=>onState(book,{status:event.target.value})}><option value="to_read">{t("待读")}</option><option value="reading">{t("在读")}</option>{(!trial||book.status==='finished')&&<option value="finished" disabled={trial}>{t("已看完")}</option>}</select></label>}
    {guest&&<button className="rr-link rr-save-after-login" onClick={()=>onFavorite(book)}><Bookmark size={16}/>{t("登录后收藏或加入书单")}</button>}
    <ShareBook book={book}/>
    {comments&&<button type="button" className="rr-link rr-comments-shortcut" onClick={openComments}><MessageSquare size={17} aria-hidden="true"/>{t("查看评论")}</button>}
   </div>
  </article>
  <div className="rr-detail-columns">
   <div className="rr-detail-sections">
    <section><h2>{t("内容简介")}</h2><p className="rr-synopsis">{book.description||t("这本书还没有添加简介。")}</p></section>
    {comments&&<BookComments key={book.id} bookId={book.id} loginHref={loginHref} headingRef={commentHeading}/>}
    <section><h2>{t("馆藏版本")}</h2>{book.versions.length?<ul className="rr-editions">{book.versions.map(v=><li key={v.id}><span className="rr-file-tag">{formatLabel(v.format)}</span><div>{v.available?t("可在线阅读"):t("内容准备中")}{v.pages>0&&<small>{trial&&v.format.toLowerCase()==='pdf'?t("试读 ")+access.preview_pages+t(" 页"):v.pages+t(" 页")}</small>}</div>{v.available&&<button className="rr-link" type="button" onClick={()=>onRead(book,v.id,restart)}>{t(readLabel(book,guest))}<ArrowRight size={16} aria-hidden="true"/></button>}</li>)}</ul>:<p>{t("暂无可读版本。")}</p>}</section>
   </div>
   <aside className="rr-detail-aside">
    <section><h2>{t("书目信息")}</h2><dl><Fact label={t("作者")}>{authors.length?<AuthorLinks names={authors}/>:t("未标注")}</Fact><Fact label={t("出版社")}>{book.publisher||t("未标注")}</Fact><Fact label={t("出版年份")}>{book.year||t("未标注")}</Fact><Fact label={t("页数")}>{book.print_pages||t("未标注")}</Fact><Fact label="ISBN">{book.isbn||t("未标注")}</Fact>{book.series?.trim()&&<Fact label={t("丛书")}><a className="rr-meta-link" href={catalogueHref({series:book.series.trim()})}>{book.series.trim()}</a></Fact>}</dl></section>
    {related.length>0&&<section><h2>{t("相关图书")}</h2><ul className="rr-related">{related.map(({book:item,reason})=><li key={item.id}><a href={bookHref(item,back)}><PortalCover book={item} guest={guest}/><span><strong>{item.title}</strong><small>{reason}</small></span><ArrowRight size={15} aria-hidden="true"/></a></li>)}</ul></section>}
   </aside>
  </div>
 </div>;
}
