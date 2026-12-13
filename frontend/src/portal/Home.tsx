import {useSitePreferences} from '../sitePreferences';
import {useEffect,useMemo,useRef,type CSSProperties} from 'react';
import {ArrowRight,BookOpen,ChevronLeft,ChevronRight,Compass,Files,ListOrdered,LockKeyhole,Search} from 'lucide-react';
import {go,type Book} from '../api';
import {catalogueFormats,catalogueHref,formatLabel,readableVersion} from '../catalogueModel';
import {browseThemes,deskEntries,deskHref,savedProgress} from '../readingDeskModel';
import {homeShelfHref,homeShelfSizes,homeShelfState,paginateHomeShelf,type HomeShelfState} from '../homeShelfModel';
import {PortalCover,readLabel,type BookActions} from './BookPresentation';
import CollectionTile from './CollectionTile';
import {Advertisement,Announcement,useSiteNotices} from './SiteNotices';

function BookMarkArt(){
 return <svg className="rr-hero-art" viewBox="0 0 530 400" fill="none" aria-hidden="true">
  <defs>
   <linearGradient id="rr-art-paper" x1="130" y1="126" x2="412" y2="304" gradientUnits="userSpaceOnUse"><stop stopColor="#dce8c9"/><stop offset="1" stopColor="#9fad89"/></linearGradient>
   <linearGradient id="rr-art-leaf" x1="282" y1="81" x2="435" y2="285" gradientUnits="userSpaceOnUse"><stop stopColor="#f9f1d8"/><stop offset="1" stopColor="#ccd9aa"/></linearGradient>
  </defs>
  <circle cx="286" cy="199" r="151" fill="#28483b" stroke="#4d6c55" strokeWidth="1"/>
  <circle cx="286" cy="199" r="130" stroke="#56755e" strokeWidth="1" strokeDasharray="2 7"/>
  <path d="M92 271h47m-24-24v48M429 105h42m-21-21v42M405 334h28m-14-14v28" stroke="#a8bd87" opacity=".8"/>
  <path d="M142 166c55-23 96-20 142 6 46-26 87-29 142-6v126c-53-16-100-12-142 12-42-24-89-28-142-12V166Z" fill="#101f1a" opacity=".67" transform="translate(0 11)"/>
  <path d="M138 166c55-23 100-20 146 6 46-26 91-29 146-6v124c-53-16-104-12-146 12-42-24-93-28-146-12V166Z" fill="#5b7757" stroke="#92a981" strokeWidth="2"/>
  <path d="M151 146c53-13 96-3 133 26v114c-39-24-83-33-133-22V146Z" fill="url(#rr-art-paper)"/>
  <path d="M284 172c37-29 80-39 133-26v118c-50-11-94-2-133 22V172Z" fill="#b5c29a"/>
  <path d="M284 170c31-43 65-68 113-78v134c-44 10-81 29-113 60V170Z" fill="url(#rr-art-leaf)"/>
  <path d="M166 168c37-5 68 3 98 21m-98 2c37-5 68 3 98 21m-98 2c37-5 68 3 98 21m-98 2c25-3 49 1 71 9m68-57c20-20 44-35 73-43m-73 65c20-20 44-35 73-43m-73 64c15-15 33-27 53-36" stroke="#6d8262" strokeWidth="1.6" strokeLinecap="round" opacity=".64"/>
  <path d="M345 112c7-4 14-7 22-10v65l-11-6-11 13v-62Z" fill="#e8c66c"/>
  <path d="M284 174v112" stroke="#819575" strokeWidth="1.35"/>
 </svg>;
}

export default function Home({books,hash,guest=false,...actions}:{books:Book[];hash:string;guest?:boolean}&BookActions){
 const {t,locale}=useSitePreferences();
 const notices=useSiteNotices('home',guest);
 const state=homeShelfState(hash),title=useRef<HTMLHeadingElement>(null);
 const themes=useMemo(()=>browseThemes(books).filter(group=>group.name!=='原创短读'&&group.books.length>=2).slice(0,6),[books]);
 const formats=useMemo(()=>catalogueFormats(books),[books]);
 const current=useMemo(()=>guest?undefined:deskEntries(books,'recent').find(book=>book.status!=='finished'),[books,guest]);
 const active=themes.find(group=>group.name===state.theme);
 const result=paginateHomeShelf(active?.books||books,state.theme&&!active?1:state.page,state.size);
 const selected=result.items;
 const pageNumbers=[...new Set([1,result.page-1,result.page,result.page+1,result.pages])].filter(page=>page>0&&page<=result.pages).sort((a,b)=>a-b);
 const shelfHref=catalogueHref({category:active?.name||''});
 const currentShelf={...state,theme:active?.name??'',page:result.page};
 const update=(patch:Partial<HomeShelfState>)=>{
  // A second interaction can arrive before the first hashchange has rendered.
  const latest=homeShelfState(location.hash);
  const theme=themes.find(group=>group.name===latest.theme)?.name??'';
  go(homeShelfHref({...latest,theme,page:1,...patch}).slice(1));
 };
 const focusShelf=()=>{
  title.current?.focus({preventScroll:true});
  title.current?.scrollIntoView({block:'start'});
 };
 useEffect(()=>{if(state.atShelf)focusShelf();},[state.atShelf]);
 const goPage=(page:number)=>{update({page});focusShelf();};
 const number=(value:number)=>value.toLocaleString(locale);
 return <div className="rr-wrap rr-home">
  <Announcement item={notices?.announcement}/>
  <div className="rr-entry-grid"><section className="rr-hero rr-entry-search" aria-labelledby="rr-home-title">
   <div className="rr-hero-copy">
    <h1 id="rr-home-title">{t("今天想读什么？")}</h1>
    <p>{t("用书名、作者或 ISBN 查找馆藏。")}</p>
    <form className="rr-home-search" role="search" aria-label={t("搜索馆藏")} onSubmit={event=>{event.preventDefault();const query=String(new FormData(event.currentTarget).get('q')||'').trim();go(catalogueHref({q:query,sort:query?'relevance':'recent'}).slice(1));}}>
     <Search size={22} aria-hidden="true"/><input type="search" name="q" maxLength={200} aria-label={t("书名、作者或 ISBN")} placeholder={t("输入书名、作者或 ISBN")} autoComplete="off"/><button type="submit">{t("搜索")}<ArrowRight size={17} aria-hidden="true"/></button>
    </form>
   </div>
   <BookMarkArt/>
  </section>
  <section className="rr-entry-side" aria-labelledby="rr-entry-side-title">
   {current?<><h2 id="rr-entry-side-title">{t("上次阅读")}</h2>
    <div className="rr-entry-current"><div className="rr-entry-cover"><PortalCover book={current}/></div><div><strong>{current.title}</strong><p>{t(savedProgress(current).label)}</p></div></div>
    <div className="rr-entry-resume"><button className="rr-button rr-primary" onClick={()=>actions.onRead(current,readableVersion(current)?.id)}>{readLabel(current)==='在线试读'?t("继续试读"):t("继续阅读")}<ArrowRight size={16} aria-hidden="true"/></button><a className="rr-link" href={deskHref('recent')}>{t("阅读记录")}</a></div>
   </>:<div><h2 id="rr-entry-side-title">{t("浏览馆藏")}</h2><p className="rr-entry-hint">{t("从阅读权限或主题开始找书。")}</p></div>}
   <nav className="rr-entry-links" aria-label={t("快速浏览")}>
    <a href="#/catalogue?access=free"><BookOpen size={17} aria-hidden="true"/><span>{t("免费阅读")}</span><ArrowRight size={15} aria-hidden="true"/></a>
    <a href="#/catalogue?access=vip"><LockKeyhole size={17} aria-hidden="true"/><span>{t("VIP 书籍")}</span><ArrowRight size={15} aria-hidden="true"/></a>
    <a href="#/topics"><Compass size={17} aria-hidden="true"/><span>{t("浏览专题")}</span><ArrowRight size={15} aria-hidden="true"/></a>
    <a href="#/collections"><ListOrdered size={17} aria-hidden="true"/><span>{t("精选书单")}</span><ArrowRight size={15} aria-hidden="true"/></a>
   </nav>
  </section></div>
  <Advertisement item={notices?.ad}/>
  <section className="rr-featured" aria-labelledby="rr-recent-title"><header className="rr-section-heading"><div><h2 id="rr-recent-title" ref={title} tabIndex={-1}>{t("馆藏书架")}</h2><p>{t("馆藏 {count} 本",{count:number(books.length)})}</p></div><a className="rr-button" href={shelfHref}>{active?t("查看该主题"):t("全部图书")} <ArrowRight size={17} aria-hidden="true"/></a></header>
   <div className="rr-home-shelf-controls">
    {themes.length>0&&<div className="rr-theme-switch" role="group" aria-label={t("书架主题")}><button className="rr-button" type="button" aria-pressed={!active} onClick={()=>update({theme:''})}>{t("最近入库")}</button>{themes.map(group=><button className="rr-button" key={group.name} type="button" aria-pressed={group.name===active?.name} onClick={()=>update({theme:group.name})}>{group.name}</button>)}</div>}
    {books.length>0&&<label className="rr-home-page-size">{t("每页显示")}<select value={state.size} onChange={event=>{
     const size=homeShelfSizes.find(option=>String(option)===event.target.value);
     if(size)update({size});
    }}>{homeShelfSizes.map(size=><option key={size} value={size}>{t("{count} 本",{count:number(size)})}</option>)}</select></label>}
   </div>
   {selected.length?<><div className="rr-collection-grid" style={{'--rr-collection-size':Math.min(6,Math.max(selected.length,2))} as CSSProperties}>{selected.map(book=><CollectionTile key={book.id} book={book} guest={guest} from={homeShelfHref({...currentShelf,atShelf:true})}/>)}</div>
    <div className="rr-home-shelf-footer">
     <p role="status">{t("显示第 {first}–{last} 本，共 {total} 本",{first:number(result.first),last:number(result.last),total:number(result.total)})}</p>
     {result.pages>1&&<nav className="rr-pagination" aria-label={t("首页书架分页")}>
      <button className="rr-icon-button" type="button" disabled={result.page===1} onClick={()=>goPage(result.page-1)} aria-label={t("上一页")}><ChevronLeft size={17} aria-hidden="true"/></button>
      {pageNumbers.map((page,index)=><span key={page} data-distant={Math.abs(page-result.page)>1}>
       {index>0&&page>pageNumbers[index-1]+1&&<span className="rr-home-page-gap" aria-hidden="true">…</span>}
       <button className="rr-icon-button" type="button" aria-current={page===result.page?'page':undefined} aria-label={t("第 {page} 页",{page:number(page)})} onClick={()=>goPage(page)}>{number(page)}</button>
      </span>)}
      <button className="rr-icon-button" type="button" disabled={result.page===result.pages} onClick={()=>goPage(result.page+1)} aria-label={t("下一页")}><ChevronRight size={17} aria-hidden="true"/></button>
     </nav>}
    </div>
   </>:<div className="rr-empty"><BookOpen size={28}/><h3>{t("暂无已发布图书")}</h3><p>{t("图书发布后会显示在这里。")}</p></div>}
  </section>
  {formats.length>0&&<section className="rr-format-shelf" aria-labelledby="rr-format-title"><div><h2 id="rr-format-title"><Files size={21} aria-hidden="true"/>{t("按格式浏览")}</h2><p>{t("选择你习惯的阅读方式。")}</p></div><nav aria-label={t("图书文件格式")}>{formats.map(format=><a key={format} className="rr-button" href={catalogueHref({format})}>{formatLabel(format)}<ArrowRight size={16} aria-hidden="true"/></a>)}</nav></section>}
 </div>;
}
