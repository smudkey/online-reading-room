import {useEffect,useId,useMemo,useRef,useState} from 'react';
import {Building2,ListFilter,Search,Tag,UserRound,X} from 'lucide-react';
import {Dialog} from './components';
import NavGlyph from './NavGlyph';
import {catalogOptions,facetLabels,facetValues,matchesFacetOption,type CatalogBook,type Facet,type FacetKind} from './catalogFacets';
import './catalogMetadata.css';
const facetIcons={author:UserRound,publisher:Building2,tag:Tag};
const pageSize:Record<FacetKind,number>={author:10,publisher:40,tag:40};

function FacetDialog({books,facet,onPick,onClose}:{books:readonly CatalogBook[];facet:Facet|null;onPick:(value:Facet|null)=>void;onClose:()=>void}){
 const [kind,setKind]=useState<FacetKind>(facet?.kind??'author');
 const [search,setSearch]=useState('');
 const [limit,setLimit]=useState(()=>pageSize[kind]);
 const list=useRef<HTMLUListElement>(null),listId=useId(),revealFrom=useRef<number|null>(null);
 const options=useMemo(()=>catalogOptions(books,kind),[books,kind]);
 const shown=options.filter(value=>matchesFacetOption(value.value,search));
 useEffect(()=>{
  const index=revealFrom.current;
  revealFrom.current=null;
  if(index!==null)list.current?.children.item(index)?.querySelector('button')?.focus();
 },[limit]);
 return <Dialog title="分类浏览" onClose={onClose} className="catalog-dialog catalog-facet-dialog">
  <div className="catalog-facet-tabs" role="group" aria-label="分类类型">
   {(Object.keys(facetLabels) as FacetKind[]).map(key=>{
    const Icon=facetIcons[key];
    return <button key={key} type="button" data-facet-kind={key} aria-pressed={kind===key} onClick={()=>{setKind(key);setSearch('');setLimit(pageSize[key]);}}>
     <Icon size={15} aria-hidden="true"/>{facetLabels[key]}
    </button>;
   })}
  </div>
  <div className="catalog-facet-search"><Search size={16} aria-hidden="true"/><input type="search" value={search}
   aria-label={'搜索'+facetLabels[kind]} placeholder={'搜索'+facetLabels[kind]}
   onChange={event=>{setSearch(event.target.value);setLimit(pageSize[kind]);}}/></div>
  {shown.length===0?<p className="muted" role="status">{search?'没有匹配的分类。':'此书库暂无此类资料。'}</p>:
   <ul ref={list} id={listId} className="catalog-facet-list" aria-label={facetLabels[kind]+'分类'}>
    {shown.slice(0,limit).map(option=><li key={option.value}><button type="button"
     aria-pressed={facet?.kind===kind&&facet.value===option.value}
     onClick={()=>onPick({kind,value:option.value})}><span>{option.value}</span><small>{option.count} 本</small></button></li>)}
   </ul>}
  {limit<shown.length&&<button type="button" aria-controls={listId}
   onClick={()=>{if(kind==='author')revealFrom.current=limit;setLimit(n=>n+pageSize[kind]);}}>
   {kind==='author'?'显示更多':'显示更多分类'}</button>}
  {facet&&<button type="button" className="catalog-clear" onClick={()=>onPick(null)}>清除分类</button>}
 </Dialog>;
}

export function CatalogFacetControl({books,facet,onPick}:{books:readonly CatalogBook[];facet:Facet|null;onPick:(value:Facet|null)=>void}){
 const [open,setOpen]=useState(false);
 return <div className="catalog-facet-controls">
  <div className={'catalog-filter-control'+(facet?' has-facet':'')}>
   <button className="catalog-filter-open" type="button" aria-haspopup="dialog"
    aria-label={facet?'分类：'+facetLabels[facet.kind]+' '+facet.value:undefined}
    title={facet?facetLabels[facet.kind]+'：'+facet.value:undefined} onClick={()=>setOpen(true)}>
    <NavGlyph icon={ListFilter} tone="filter"/><span>{facet?facetLabels[facet.kind]+'：'+facet.value:'分类'}</span>
   </button>
   {facet&&<button type="button" className="catalog-filter-clear"
    aria-label={'清除'+facetLabels[facet.kind]+'筛选：'+facet.value} onClick={()=>onPick(null)}><X size={15} aria-hidden="true"/></button>}
  </div>
  {open&&<FacetDialog books={books} facet={facet} onPick={value=>{onPick(value);setOpen(false);}} onClose={()=>setOpen(false)}/>}
 </div>;
}

export function FacetLinks({book,kind,onPick,empty='待补充'}:{book:CatalogBook;kind:FacetKind;onPick?:(facet:Facet)=>void;empty?:string}){
 const values=facetValues(book,kind);
 return values.length?<span className="catalog-links">{values.map(value=>onPick?
  <button type="button" key={value} onClick={()=>onPick({kind,value})}>{value}</button>:<span key={value}>{value}</span>)}</span>:<>{empty}</>;
}
