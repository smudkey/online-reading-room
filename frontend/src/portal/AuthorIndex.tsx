import {useSitePreferences} from '../sitePreferences';
import {useMemo,useState} from 'react';
import {ArrowRight,Search,X} from 'lucide-react';
import type {Book} from '../api';
import {authorKey,catalogueAuthors,catalogueHref} from '../catalogueModel';
import {PortalCover} from './BookPresentation';
import PageIntro from './PageIntro';
import './authorIndex.css';

const PAGE_SIZE=24;

export default function AuthorIndex({books,guest=false}:{books:Book[];guest?:boolean}){
 const {t}=useSitePreferences();
 const authors=useMemo(()=>catalogueAuthors(books),[books]);
 const [query,setQuery]=useState(''),[sort,setSort]=useState<'name'|'count'>('name'),[limit,setLimit]=useState(PAGE_SIZE);
 const results=useMemo(()=>{
  const search=authorKey(query);
  const matches=authors.filter(group=>!search||authorKey(group.name).includes(search));
  if(sort==='count')matches.sort((a,b)=>b.books.length-a.books.length);
  return matches;
 },[authors,query,sort]);
 const search=(q:string)=>{setQuery(q);setLimit(PAGE_SIZE);};
 return <div className="rr-wrap rr-authors">
  <PageIntro title={t("作者索引")} description={t("搜索作者姓名，查看馆藏里的独著和合著。")} actions={<a className="rr-button" href="#/catalogue">{t("浏览全部图书")} <ArrowRight size={17} aria-hidden="true"/></a>}/>
  <section className="rr-author-directory" aria-labelledby="rr-author-results">
   <div className="rr-author-toolbar">
    <div className="rr-author-search" role="search" aria-label={t("搜索作者索引")}>
     <label htmlFor="rr-author-query">{t("查找作者")}</label>
     <div><Search size={19} aria-hidden="true"/><input id="rr-author-query" type="search" maxLength={200} value={query} onChange={event=>search(event.target.value)} placeholder={t("输入作者姓名的一部分")}/>
      {query&&<button type="button" className="rr-icon-button" aria-label={t("清除作者搜索")} onClick={()=>{search('');document.getElementById('rr-author-query')?.focus();}}><X size={17} aria-hidden="true"/></button>}</div>
    </div>
    <label className="rr-author-sort">{t("排序方式")}<select value={sort} onChange={event=>{setSort(event.target.value==='count'?'count':'name');setLimit(PAGE_SIZE);}}><option value="name">{t("按姓名")}</option><option value="count">{t("按馆藏数量")}</option></select></label>
   </div>
   <h2 id="rr-author-results" className="rr-author-result-count" aria-live="polite">{results.length.toLocaleString()} {t("位作者")}</h2>
   {results.length>0?<ul className="rr-author-list">{results.slice(0,limit).map(group=><li key={authorKey(group.name)}>
    <a href={catalogueHref({author:group.name})}>
     <div className="rr-author-cover" aria-hidden="true"><PortalCover book={group.books[0]} guest={guest}/></div>
     <div className="rr-author-row-copy"><strong>{group.name}</strong><span>{t("馆藏")} {group.books.length.toLocaleString()} {t("本")}</span></div>
     <ArrowRight size={17} aria-hidden="true"/>
    </a>
   </li>)}</ul>:<div className="rr-empty"><h3>{query.trim()?t("没有找到匹配的作者"):t("馆藏暂无作者信息")}</h3><p>{query.trim()?t("试试输入姓名的一部分。也可以到找书页按书名搜索。"):t("已标注作者的图书发布后，会出现在这里。")}</p><a className="rr-button" href="#/catalogue">{t("去找书")}</a></div>}
   {results.length>limit&&<button type="button" className="rr-button rr-author-more" onClick={()=>setLimit(current=>current+PAGE_SIZE)}>{t("显示更多作者")}</button>}
  </section>
 </div>;
}
