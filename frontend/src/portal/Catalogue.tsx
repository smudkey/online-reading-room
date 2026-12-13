import {useSitePreferences} from '../sitePreferences';
import {useMemo,type ReactNode} from 'react';
import {ChevronLeft,ChevronRight,Grid2X2,List,Search,X} from 'lucide-react';
import {go,type Book} from '../api';
import {catalogueAuthors,catalogueFacets,catalogueFilters,catalogueFormats,catalogueHref,catalogueResult,catalogueSeries,catalogueTags,formatLabel,type CatalogueFilters} from '../catalogueModel';
import {BookCard,type BookActions} from './BookPresentation';

import PageIntro from './PageIntro';
import {Advertisement,Announcement,useSiteNotices} from './SiteNotices';
import {CatalogueFiltersPanel,CatalogueSearch,statusOptions} from './CatalogueControls';
import SavedCatalogueSearches from './SavedCatalogueSearches';

function FilterPill({children,onRemove}:{children:ReactNode;onRemove:()=>void}){
 const {t}=useSitePreferences();
 return <button type="button" className="rr-filter-pill" onClick={onRemove} aria-label={t("移除筛选：")+children}>{children}<X size={15} aria-hidden="true"/></button>;
}
export default function Catalogue({books,hash,guest=false,...actions}:{books:Book[];hash:string;guest?:boolean}&BookActions){
 const {t}=useSitePreferences();
 const notices=useSiteNotices('catalogue',guest);
 const filters=useMemo(()=>{const parsed=catalogueFilters(hash);return guest?{...parsed,status:''}:parsed;},[hash,guest]);
 const formats=useMemo(()=>catalogueFormats(books),[books]);
 const tags=useMemo(()=>catalogueTags(books),[books]);
 const authors=useMemo(()=>catalogueAuthors(books).map(group=>group.name),[books]);
 const series=useMemo(()=>catalogueSeries(books).map(group=>group.name),[books]);
 const result=useMemo(()=>catalogueResult(books,filters),[books,filters]);
 const facets=useMemo(()=>catalogueFacets(books,filters),[books,filters]);
 const from=catalogueHref({...filters,page:result.page});
 const update=(patch:Partial<CatalogueFilters>,keepPage=false)=>go(catalogueHref({...filters,...patch,page:patch.page??(keepPage?result.page:1)}).slice(1));
 const focusResults=()=>requestAnimationFrame(()=>{
  const heading=document.getElementById('rr-results-title');
  heading?.focus({preventScroll:true});
  heading?.scrollIntoView({block:'start'});
 });
 const goPage=(page:number)=>{update({page});focusResults();};
 const reset=()=>update({q:'',category:'',author:'',series:'',format:'',access:'all',status:'',sort:filters.sort==='relevance'?'recent':filters.sort});
 const totalActive=[filters.q,filters.category,filters.author,filters.series,filters.format,filters.access!=='all',filters.status].filter(Boolean).length;
 const pages=[...new Set([1,result.page-2,result.page-1,result.page,result.page+1,result.page+2,result.pages])].filter(n=>n>0&&n<=result.pages).sort((a,b)=>a-b);
 return <div className="rr-wrap rr-catalogue">
  <Announcement item={notices?.announcement}/>
  <PageIntro title={t("找书")} description={t("用关键词、格式或阅读权限缩小范围。")} actions={<CatalogueSearch query={filters.q} onSearch={q=>{update({q,sort:q?'relevance':'recent'});focusResults();}}/>}/>
  {!guest&&<SavedCatalogueSearches filters={filters} active={totalActive>0} onApply={href=>{go(href.slice(1));focusResults();}}/>}
  <div className="rr-catalogue-layout">
   <CatalogueFiltersPanel filters={filters} facets={facets} tags={tags.map(tag=>tag.value)} formats={formats} authors={authors} series={series} total={result.total} activeCount={totalActive} guest={guest} onUpdate={update} onReset={reset} onResults={focusResults}/>
   <section className="rr-results" aria-labelledby="rr-results-title">
    <div className="rr-result-tools"><h2 id="rr-results-title" tabIndex={-1} aria-live="polite">{result.total.toLocaleString()} {t("本图书")}</h2><div>
      <label className="rr-sort"><span className="sr-only">{t("排序")}</span><select aria-label={t("排序")} value={filters.sort==='relevance'&&!filters.q?'recent':filters.sort} onChange={event=>update({sort:event.target.value as CatalogueFilters['sort']})}>{filters.q&&<option value="relevance">{t("最相关")}</option>}<option value="recent">{t("最近入库")}</option><option value="title">{t("书名排序")}</option></select></label>
      <div className="rr-view-switch" role="group" aria-label={t("展示方式")}><button className="rr-icon-button" type="button" aria-label={t("网格视图")} aria-pressed={filters.view==='grid'} onClick={()=>update({view:'grid'},true)}><Grid2X2 size={17}/></button><button className="rr-icon-button" type="button" aria-label={t("列表视图")} aria-pressed={filters.view==='list'} onClick={()=>update({view:'list'},true)}><List size={19}/></button></div>
     </div></div>
    {totalActive>0&&<div className="rr-applied" aria-label={t("已应用筛选")}>{filters.q&&<FilterPill onRemove={()=>update({q:'',sort:filters.sort==='relevance'?'recent':filters.sort})}>{t("关键词：")+filters.q}</FilterPill>}{filters.category&&<FilterPill onRemove={()=>update({category:''})}>{filters.category}</FilterPill>}{filters.author&&<FilterPill onRemove={()=>update({author:''})}>{filters.author}</FilterPill>}{filters.series&&<FilterPill onRemove={()=>update({series:''})}>{t("丛书：")+filters.series}</FilterPill>}{filters.format&&<FilterPill onRemove={()=>update({format:''})}>{formatLabel(filters.format)}</FilterPill>}{filters.access!=='all'&&<FilterPill onRemove={()=>update({access:'all'})}>{filters.access==='free'?t("免费"):'VIP'}</FilterPill>}{filters.status&&<FilterPill onRemove={()=>update({status:''})}>{t(statusOptions.find(([id])=>id===filters.status)?.[1]||filters.status)}</FilterPill>}</div>}
    {result.total>0?<div className={'rr-book-grid'+(filters.view==='list'?' rr-book-list':'')}>{result.items.map(book=><BookCard key={book.id} book={book} guest={guest} from={from} {...actions}/>)}</div>:<div className="rr-empty"><Search size={28}/><h3>{totalActive?t("没有匹配的图书"):t("暂无已发布图书")}</h3><p>{totalActive?t("试试缩短关键词；如果馆藏还没有这本书，可以推荐收录。"):t("图书发布后会显示在这里。")}</p><div className="row wrap">{totalActive>0&&<button className="rr-button" type="button" onClick={reset}>{t("清除筛选")}</button>}<a className="rr-button" href={'#/requests'+(filters.q?'?title='+encodeURIComponent(filters.q.slice(0,160)):'')}>{t("推荐馆藏")}</a></div></div>}
    {result.pages>1&&<nav className="rr-pagination" aria-label={t("图书分页")}><button className="rr-icon-button" disabled={result.page===1} onClick={()=>goPage(result.page-1)} aria-label={t("上一页")}><ChevronLeft size={17}/></button>{pages.map((page,index)=><span key={page}>{index>0&&page>pages[index-1]+1&&<span aria-hidden="true">…</span>}<button className="rr-icon-button" aria-label={t("第 ")+page+t(" 页")} aria-current={page===result.page?'page':undefined} onClick={()=>goPage(page)}>{page}</button></span>)}<button className="rr-icon-button" disabled={result.page===result.pages} onClick={()=>goPage(result.page+1)} aria-label={t("下一页")}><ChevronRight size={17}/></button></nav>}
   </section>
  </div>
  <Advertisement item={notices?.ad}/>
 </div>;
}
