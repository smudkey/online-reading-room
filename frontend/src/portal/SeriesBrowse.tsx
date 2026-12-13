import {useSitePreferences} from '../sitePreferences';
import {useMemo,useState} from 'react';
import {ArrowRight} from 'lucide-react';
import type {Book} from '../api';
import {catalogueHref,catalogueSeries} from '../catalogueModel';
import {PortalCover} from './BookPresentation';
import './seriesBrowse.css';

export default function SeriesBrowse({books,guest}:{books:Book[];guest:boolean}){
 const {t}=useSitePreferences();
 const groups=useMemo(()=>catalogueSeries(books).filter(group=>group.books.length>=2),[books]);
 const [limit,setLimit]=useState(6);
 if(!groups.length)return null;
 return <section className="rr-series-browse" aria-labelledby="rr-series-title">
  <header className="rr-section-heading"><div><h2 id="rr-series-title">{t("按丛书浏览")}</h2><p>{t("找齐同一丛书的馆藏，再按格式或阅读权限筛选。")}</p></div></header>
  <ul className="rr-series-list">
   {groups.slice(0,limit).map(group=><li key={group.name}>
    <a href={catalogueHref({series:group.name})}>
     <div className="rr-series-covers" aria-hidden="true">{group.books.slice(0,3).map(book=><PortalCover key={book.id} book={book} guest={guest}/>)}</div>
     <span className="rr-series-copy"><strong>{group.name}</strong><small>{group.books.length.toLocaleString()} {t("本图书")}</small></span><ArrowRight size={18} aria-hidden="true"/>
    </a>
   </li>)}
  </ul>
  {groups.length>limit&&<button className="rr-button rr-series-more" type="button" onClick={()=>setLimit(n=>n+6)}>{t("显示更多丛书")}</button>}
 </section>;
}
