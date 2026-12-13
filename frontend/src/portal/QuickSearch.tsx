import {useSitePreferences} from '../sitePreferences';
import {useDeferredValue,useEffect,useId,useMemo,useRef,useState,type KeyboardEvent} from 'react';
import {ArrowDown,ArrowRight,ArrowUp,Bookmark,BookOpen,ChevronDown,ChevronRight,CircleX,Compass,CornerDownLeft,Search,UsersRound} from 'lucide-react';
import {go,type Book} from '../api';
import {bookHref,catalogueHref,searchSuggestions} from '../catalogueModel';
import {Dialog} from '../components';
import {savedSearchEndpoint,type SavedSearchList} from '../savedSearchesModel';
import {useWebResource} from '../useWebResource';
import {AccessTag,PortalCover} from './BookPresentation';
import './quickSearch.css';

const shortcuts=[
 {label:'免费图书',url:'#/catalogue?access=free',Icon:BookOpen},
 {label:'按作者找书',url:'#/authors',Icon:UsersRound},
 {label:'浏览专题',url:'#/topics',Icon:Compass},
];
const MAX_SUGGESTIONS=6;
const PINNED_SEARCHES=3;

function QuickSavedSearches({hidden,onClose}:{hidden:boolean;onClose:()=>void}){
 const {t}=useSitePreferences();
 const {data}=useWebResource<SavedSearchList>(savedSearchEndpoint);
 const [expanded,setExpanded]=useState(false);
 const section=useId(),list=useId();
 if(!data?.searches.length)return null;
 const {searches}=data;
 return <section className="rr-quick-saved" hidden={hidden} aria-labelledby={section}>
  <div className="rr-quick-saved-title">
   <h3 id={section} className="rr-quick-section-label">{t('常用筛选')}</h3>
   {searches.length>PINNED_SEARCHES&&<button type="button" className="rr-link" aria-expanded={expanded} aria-controls={list} onClick={()=>setExpanded(value=>!value)}>
    {expanded?t('收起常用筛选'):t('查看全部 {count} 组',{count:searches.length})}<ChevronDown size={14} aria-hidden="true"/>
   </button>}
  </div>
  <ul id={list} className="rr-quick-saved-list">
   {searches.slice(0,expanded?undefined:PINNED_SEARCHES).map(item=><li key={item.id}>
    <a href={catalogueHref(item.filters)} onClick={onClose} aria-label={t('应用筛选：{name}',{name:item.name})} title={item.name}>
     <Bookmark size={15} aria-hidden="true"/><span>{item.name}</span>
    </a>
   </li>)}
  </ul>
 </section>;
}

export default function QuickSearch({books,guest,onClose}:{books:Book[];guest:boolean;onClose:()=>void}){
 const {t}=useSitePreferences();
 const [query,setQuery]=useState(''),[activeId,setActiveId]=useState<string|null>(null);
 const input=useRef<HTMLInputElement>(null),scroll=useRef<HTMLDivElement>(null),list=useId(),field=useId();
 const term=query.trim(),deferred=useDeferredValue(term),pending=term!==deferred;
 const matches=useMemo(()=>deferred?searchSuggestions(books,deferred,MAX_SUGGESTIONS):books.slice(0,3),[books,deferred]);
 const results=pending?[]:matches;
 const selected=results.findIndex(book=>book.id===activeId);
 const resultsLabel=t(term?'匹配图书':'最近入库');
 const searchHref=catalogueHref({q:term,sort:term?'relevance':'recent'});
 useEffect(()=>{
  // The phone keyboard can shrink the visible viewport without resizing the page.
  const viewport=window.visualViewport,dialog=input.current?.closest('dialog');
  if(!viewport||!dialog)return;
  const resize=()=>{
   if(viewport.scale===1&&viewport.height<window.innerHeight)dialog.style.setProperty('--rr-search-viewport',viewport.height+'px');
   else dialog.style.removeProperty('--rr-search-viewport');
  };
  resize();
  viewport.addEventListener('resize',resize);
  return()=>viewport.removeEventListener('resize',resize);
 },[]);
 const navigate=(hash:string)=>{onClose();go(hash.slice(1));};
 const choose=(book:Book)=>navigate(bookHref(book,searchHref));
 const updateQuery=(value:string)=>{
  setQuery(value);setActiveId(null);
  if(scroll.current)scroll.current.scrollTop=0;
 };
 const keys=(event:KeyboardEvent<HTMLInputElement>)=>{
  if(event.nativeEvent.isComposing||event.keyCode===229)return;
  if(event.key==='Enter'){
   event.preventDefault();
   if(results[selected])choose(results[selected]);
   else navigate(searchHref);
   return;
  }
  if(!results.length||(event.key!=='ArrowDown'&&event.key!=='ArrowUp'))return;
  event.preventDefault();
  const step=event.key==='ArrowDown'?1:-1;
  const index=selected<0?(step>0?0:results.length-1):(selected+step+results.length)%results.length;
  setActiveId(results[index].id);
  requestAnimationFrame(()=>document.getElementById(list+'-'+index)?.scrollIntoView({block:'nearest'}));
 };
 return <Dialog className="rr-quick-search" title={t("快速找书")} onClose={onClose} closeOnBackdrop>
  <div className="rr-quick-surface" role="search" aria-label={t("搜索馆藏")}>
   <div className="rr-quick-field">
    <Search size={22} aria-hidden="true"/>
    <label htmlFor={field} className="sr-only">{t("搜索书名、作者、出版社或 ISBN")}</label>
    <input id={field} ref={input} data-dialog-initial-focus type="search" enterKeyHint="search" role="combobox"
     aria-autocomplete="list" aria-expanded={results.length>0} aria-controls={list}
     aria-activedescendant={selected>=0?list+'-'+selected:undefined} value={query} maxLength={200}
     onChange={event=>updateQuery(event.target.value)} onKeyDown={keys}
     placeholder={t("搜索书名、作者或 ISBN")} autoComplete="off"/>
    {query&&<button type="button" className="rr-icon-button rr-quick-clear" aria-label={t("清空搜索")} title={t("清空搜索")} onClick={()=>{updateQuery('');input.current?.focus();}}><CircleX size={16} aria-hidden="true"/></button>}
   </div>
   <div className="rr-quick-scroll" ref={scroll}>
    {!term&&<nav aria-label={t("书库快捷入口")} className="rr-quick-shortcuts">
     {shortcuts.map(({label,url,Icon})=><a key={url} href={url} onClick={onClose}><Icon size={16} aria-hidden="true"/>{t(label)}</a>)}
    </nav>}
    {!guest&&<QuickSavedSearches hidden={!!term} onClose={onClose}/>}
    {results.length>0&&<h3 className="rr-quick-section-label">{resultsLabel}</h3>}
    <ul className="rr-quick-results" id={list} role="listbox" aria-label={resultsLabel} hidden={!results.length}>
     {results.map((book,index)=><li className="rr-quick-result" id={list+'-'+index} key={book.id}
      role="option" aria-selected={index===selected} onClick={()=>choose(book)}>
      <div className="rr-quick-cover" aria-hidden="true"><PortalCover book={book} guest={guest}/></div>
      <div className="rr-quick-result-copy"><strong>{book.title}</strong><small>{[book.author,book.publisher].filter(Boolean).join(' · ')||t("作者待补充")}</small></div>
      <AccessTag book={book}/><ChevronRight className="rr-quick-result-arrow" size={17} aria-hidden="true"/>
     </li>)}
    </ul>
    {pending?<p className="rr-quick-empty">{t("正在查找…")}</p>:!results.length&&<div className="rr-quick-empty">
     <span className="rr-quick-empty-icon"><Search size={20} aria-hidden="true"/></span>
     <strong>{term?t("未找到匹配的图书"):t("馆藏暂无图书")}</strong>
     <p>{term?t("试试缩短关键词，或换用作者姓名或 ISBN。"):t("图书发布后，会出现在快速搜索里。")}</p>
     {term&&<a className="rr-button" href={'#/requests?title='+encodeURIComponent(term.slice(0,160))} onClick={onClose}>{t("推荐馆藏")} <ArrowRight size={16} aria-hidden="true"/></a>}
    </div>}
    <span className="sr-only" role="status">{term&&(pending?t("正在查找…"):results.length?t("显示 {count} 条匹配图书",{count:results.length}):t("无匹配结果"))}</span>
   </div>
   <footer className="rr-quick-footer">
    <div className="rr-quick-keys" aria-hidden="true">
     <span><kbd><ArrowUp size={12}/></kbd><kbd><ArrowDown size={12}/></kbd> {t("选择")}</span>
     <span><kbd><CornerDownLeft size={12}/></kbd> {selected>=0?t("打开"):t("搜索")}</span>
     <span><kbd>Esc</kbd> {t("关闭")}</span>
    </div>
    <button className="rr-button rr-primary rr-quick-all" type="button" onClick={()=>navigate(searchHref)}>{term?t("查看全部结果"):t("浏览全部图书")} <ArrowRight size={16} aria-hidden="true"/></button>
   </footer>
  </div>
 </Dialog>;
}
