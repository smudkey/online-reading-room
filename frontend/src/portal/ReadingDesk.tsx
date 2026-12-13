import {useSitePreferences} from '../sitePreferences';
import {useMemo,useState,type ReactNode} from 'react';
import {ArrowRight,Bookmark,BookOpen,Check,Clock3,FolderOpen} from 'lucide-react';
import type {Book} from '../api';
import {bookHref,readableVersion,formatLabel} from '../catalogueModel';
import {deskEntries,deskHref,deskTab,deskTabs,savedProgress,type DeskTab} from '../readingDeskModel';
import {AccessTag,PortalCover,readLabel,type BookActions} from './BookPresentation';
import PageIntro from './PageIntro';
import ReadLaterButton from './ReadLaterButton';

const icons={shelves:FolderOpen,recent:Clock3,reading:BookOpen,favorites:Bookmark,finished:Check,later:Clock3};
const empty={
 recent:['还没有阅读记录','读过的图书会出现在这里，可以从上次的位置继续。'],
 reading:['还没有在读图书','开始阅读或在图书详情中选择“在读”，就能在这里找到。'],
 favorites:['还没有收藏','在目录或图书详情点按书签，就能把想保留的图书放在这里。'],
 later:['还没有加入稍后读的图书','找书时可点时间图标，或在详情选择“稍后读”，把想读的书留到下次。'],
 finished:['还没有已读图书','读完后可以在阅读器或书籍详情中标记为已读。'],
};
const time=new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short'});

type DeskActions=Pick<BookActions,'onRead'|'onFavorite'|'onLater'>;
function ReadingList({books,tab,onRead,onFavorite,onLater}:{books:Book[];tab:Exclude<DeskTab,'shelves'>}&DeskActions){
 const {t}=useSitePreferences();
 const [limit,setLimit]=useState(12);
 if(!books.length)return <div className="rr-empty"><BookOpen size={28}/><h3>{t(empty[tab][0])}</h3><p>{t(empty[tab][1])}</p><a className="rr-button rr-primary" href="#/catalogue">{t("去找书")} <ArrowRight size={17}/></a></div>;
 return <>
  <ul className="rr-desk-list">{books.slice(0,limit).map(book=>{
   const state=savedProgress(book),version=readableVersion(book);
   const date=tab==='later'?book.read_later_at:book.progress?.updated,stamp=date&&new Date(date);
   return <li key={book.id}>
    <div className="rr-desk-cover"><PortalCover book={book}/></div>
    <div className="rr-desk-book">
     <div className="rr-book-meta"><AccessTag book={book}/>{version&&<span>{formatLabel(version.format)}</span>}</div>
     <h3><a href={bookHref(book,deskHref(tab))}>{book.title}</a></h3>
     <div className="rr-desk-book-info"><span>{state.percent!==null&&state.percent>0&&state.percent<100?t("已读 {percent}%",{percent:state.percent}):t(state.label)}</span>{stamp&&date&&Number.isFinite(stamp.getTime())&&<time dateTime={date}>{tab==='later'?t("加入于 "):''}{time.format(stamp)}</time>}</div>
     {state.percent!==null&&<progress value={state.percent} max={100} aria-label={book.title+t("的阅读进度")}/>}
    </div>
    <div className="rr-desk-book-actions">
     {book.status==='finished'?<a className="rr-button" href={bookHref(book,deskHref(tab))}>{t("查看详情")}</a>:version&&<button type="button" className={'rr-button'+(tab==='recent'||tab==='reading'?' rr-primary':'')} onClick={()=>onRead(book,version.id)}><BookOpen size={16} aria-hidden="true"/>{book.progress&&readLabel(book)==='在线试读'?t("继续试读"):t(readLabel(book))}</button>}
     {tab==='later'?<ReadLaterButton book={book} onToggle={onLater} onRemoved={()=>document.getElementById('rr-desk-title')?.focus({preventScroll:true})}/>:<button type="button" className="rr-icon-button" aria-label={(book.favorite?t("取消收藏"):t("收藏"))+'《'+book.title+'》'} aria-pressed={book.favorite} title={book.favorite?t("取消收藏"):t("收藏")} onClick={()=>onFavorite(book)}><Bookmark size={18} fill={book.favorite?'currentColor':'none'}/></button>}
    </div>
   </li>;
  })}</ul>
  {books.length>limit&&<button className="rr-button rr-desk-more" onClick={()=>setLimit(n=>n+12)}>{t("显示更多")}</button>}
 </>;
}

export default function ReadingDesk({books,shelfCount,hash,shelves,onRead,onFavorite,onLater}:{books:Book[];shelfCount:number;hash:string;shelves:ReactNode}&DeskActions){
 const {t}=useSitePreferences();
 const tab=deskTab(hash);
 const lists=useMemo(()=>({recent:deskEntries(books,'recent'),reading:deskEntries(books,'reading'),favorites:deskEntries(books,'favorites'),finished:deskEntries(books,'finished'),later:deskEntries(books,'later')}),[books]);
 return <div className="rr-wrap rr-reading-desk">
  <PageIntro title={t("我的阅读")} description={t("继续上次阅读，或整理想读的书。")} actions={<div className="row wrap"><a className="rr-button" href="#/notes">{t("阅读笔记")}</a><a className="rr-button" href="#/statistics">{t("阅读统计")} <ArrowRight size={16} aria-hidden="true"/></a></div>}/>
  <nav className="rr-desk-tabs" aria-label={t("我的阅读分类")}>{deskTabs.map(([key,label])=>{const Icon=icons[key];return <a key={key} href={deskHref(key)} aria-current={key===tab?'page':undefined}><Icon size={16} aria-hidden="true"/><span>{t(label)}</span><small>{key==='shelves'?shelfCount:lists[key].length}</small></a>;})}</nav>
  {tab==='shelves'?shelves:<section className="rr-desk-section" aria-labelledby="rr-desk-title"><h2 id="rr-desk-title" tabIndex={-1}>{t(deskTabs.find(([key])=>key===tab)?.[1]||"")}</h2><ReadingList key={tab} books={lists[tab]} tab={tab} onRead={onRead} onFavorite={onFavorite} onLater={onLater}/></section>}
 </div>;
}
