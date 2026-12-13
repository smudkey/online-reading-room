import {useSitePreferences} from '../sitePreferences';
import {useEffect,useState} from 'react';
import {ArrowRight,ChevronDown,Search,SlidersHorizontal} from 'lucide-react';
import {authorKey,formatLabel,type CatalogueFilters,type catalogueFacets} from '../catalogueModel';

export const statusOptions=[['','全部状态'],['favorite','我的收藏'],['read_later','稍后读'],['to_read','待读'],['reading','在读'],['finished','已看完']] as const;
const accessOptions=[['all','全部权限'],['free','免费'],['vip','VIP']] as const;
type Choice=readonly [string,string];
type FiltersProps={
 filters:CatalogueFilters; facets:ReturnType<typeof catalogueFacets>; tags:string[]; formats:string[]; authors:string[]; series:string[];
 total:number; activeCount:number; guest:boolean; onUpdate:(patch:Partial<CatalogueFilters>)=>void; onReset:()=>void; onResults:()=>void;
};

function FilterGroup({title,options,value,count,onChange}:{title:string;options:readonly Choice[];value:string;count:(value:string)=>number|null;onChange:(value:string)=>void}){
 return <fieldset className="rr-filter-group"><legend>{title}</legend><div>{options.map(([id,label])=>{
  const total=count(id);
  return <button type="button" key={id} aria-pressed={value===id} disabled={total===0&&value!==id} onClick={()=>onChange(id)}>{label}{total!==null&&<small> {total.toLocaleString()}</small>}</button>;
 })}</div></fieldset>;
}

export function CatalogueSearch({query,onSearch}:{query:string;onSearch:(value:string)=>void}){
 const {t}=useSitePreferences();
 const [draft,setDraft]=useState(query);
 useEffect(()=>setDraft(query),[query]);
 return <form className="rr-catalogue-search" role="search" aria-label={t("搜索目录")} onSubmit={event=>{event.preventDefault();onSearch(draft.trim());}}>
  <Search size={20} aria-hidden="true"/><input aria-label={t("在馆藏中搜索")} type="search" name="q" maxLength={200} value={draft} onChange={event=>setDraft(event.target.value)} placeholder={t("书名、作者、出版社或 ISBN")}/><button type="submit" className="rr-button rr-primary">{t("搜索")}</button>
 </form>;
}

export function CatalogueFiltersPanel({filters,facets,tags,formats,authors,series,total,activeCount,guest,onUpdate,onReset,onResults}:FiltersProps){
 const {t}=useSitePreferences();
 const [open,setOpen]=useState(false),[moreTags,setMoreTags]=useState(false);
 const category=filters.category;
 const options=category&&!tags.slice(0,6).includes(category)?[category,...tags.filter(tag=>tag!==category)]:tags;
 const shown=moreTags?options:options.slice(0,6);
 const chosenCount=activeCount-Number(Boolean(filters.q));
 const selectedAuthor=authors.find(name=>authorKey(name)===authorKey(filters.author))||filters.author;
 return <aside className="rr-filters" aria-label={t("筛选图书")}>
  <button className="rr-button rr-mobile-filter" type="button" aria-expanded={open} aria-controls="rr-filter-content" onClick={()=>setOpen(value=>!value)}>
   <SlidersHorizontal size={17} aria-hidden="true"/> {open?t("收起筛选"):t("筛选图书")}{chosenCount>0&&<span>{chosenCount} {t("项已选")}</span>}<ChevronDown className="rr-filter-chevron" size={16} aria-hidden="true"/>
  </button>
  <div id="rr-filter-content" className={open?'is-open':''}>
   <div className="rr-filter-heading"><strong><SlidersHorizontal size={15} aria-hidden="true"/> {t("筛选")}</strong>{activeCount>0&&<button className="rr-link" type="button" onClick={onReset}>{t("清空")}</button>}</div>
   <FilterGroup title={t("阅读权限")} options={accessOptions.map(([id,label])=>[id,t(label)])} value={filters.access} count={id=>id==='all'?null:facets.count('access',id)} onChange={access=>onUpdate({access:access as CatalogueFilters['access']})}/>
   {formats.length>0&&<FilterGroup title={t("格式")} options={[[ '', t("全部格式")],...formats.map(format=>[format,formatLabel(format)] as const)]} value={filters.format} count={id=>id?facets.count('format',id):null} onChange={format=>onUpdate({format})}/>}
   {options.length>0&&<><FilterGroup title={t("主题")} options={[[ '', t("全部主题")],...shown.map(tag=>[tag,tag] as const)]} value={category} count={id=>id?facets.count('category',id):null} onChange={value=>onUpdate({category:value})}/>
    {options.length>6&&<button className="rr-link rr-more-tags" type="button" aria-expanded={moreTags} onClick={()=>setMoreTags(value=>!value)}>{moreTags?t("收起主题"):t("显示全部主题")}</button>}</>}
   {(authors.length>0||filters.author)&&<div className="rr-author-filter"><label htmlFor="rr-filter-author">{t("作者")}</label><select id="rr-filter-author" value={selectedAuthor} onChange={e=>onUpdate({author:e.target.value})}><option value="">{t("全部作者")}</option>{selectedAuthor&&!authors.includes(selectedAuthor)&&<option value={selectedAuthor}>{selectedAuthor} ({facets.count('author',selectedAuthor)})</option>}{authors.map(author=>{
    const count=facets.count('author',author);
    return <option key={author} value={author} disabled={count===0&&selectedAuthor!==author}>{author} ({count})</option>;
   })}</select><a className="rr-link rr-more-tags" href="#/authors">{t("浏览作者索引")} <ArrowRight size={14} aria-hidden="true"/></a></div>}
   {(series.length>0||filters.series)&&<div className="rr-author-filter"><label htmlFor="rr-filter-series">{t("丛书")}</label><select id="rr-filter-series" value={filters.series} onChange={e=>onUpdate({series:e.target.value})}><option value="">{t("全部丛书")}</option>{filters.series&&!series.includes(filters.series)&&<option value={filters.series}>{filters.series}</option>}{series.map(name=>{
    const count=facets.count('series',name);
    return <option key={name} value={name} disabled={count===0&&filters.series!==name}>{name} ({count})</option>;
   })}</select></div>}
   {!guest&&<FilterGroup title={t("我的阅读")} options={statusOptions.map(([id,label])=>[id,t(label)])} value={filters.status} count={id=>id?facets.count('status',id):null} onChange={status=>onUpdate({status})}/>}
   {open&&<button type="button" className="rr-button rr-primary rr-show-results" onClick={()=>{setOpen(false);onResults();}}>{t("查看")} {total} {t("本图书")}<ArrowRight size={16} aria-hidden="true"/></button>}
  </div>
 </aside>;
}
