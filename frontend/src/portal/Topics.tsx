import {useSitePreferences} from '../sitePreferences';
import {useMemo} from 'react';
import {ArrowRight,BookOpen,Tag} from 'lucide-react';
import type {Book} from '../api';
import {catalogueHref} from '../catalogueModel';
import {browseThemes} from '../readingDeskModel';
import {PortalCover} from './BookPresentation';
import PageIntro from './PageIntro';
import SeriesBrowse from './SeriesBrowse';

export default function Topics({books,guest=false}:{books:Book[];guest?:boolean}){
 const {t}=useSitePreferences();
 const groups=useMemo(()=>browseThemes(books),[books]);
 const highlighted=groups.filter(group=>group.note).slice(0,6);
 const featured=highlighted.length?highlighted:groups.filter(group=>group.name!=='原创短读').slice(0,6);
 return <div className="rr-wrap rr-topics"><PageIntro title={t("专题")} description={t("从一个主题出发，读几本能互相补充的书。")} actions={<div className="rr-topic-shortcuts"><a className="rr-button rr-primary" href="#/collections">{t("精选书单")} <ArrowRight size={17} aria-hidden="true"/></a><a className="rr-button" href="#/authors">{t("浏览作者索引")}</a></div>}/>
  {featured.length>0&&<div className="rr-topic-grid">{featured.map((group,i)=><a className="rr-topic" href={catalogueHref({category:group.name})} key={group.name} data-tint={i%3}>
   <div className="rr-topic-art" aria-hidden="true">{group.books.slice(0,3).map(book=><PortalCover key={book.id} book={book} guest={guest}/>)}</div>
   <div className="rr-topic-title"><div><h2>{group.name}<small>{group.books.length.toLocaleString()} {t("本")}</small></h2>{group.note&&<p>{group.note}</p>}</div><ArrowRight size={21}/></div>
  </a>)}</div>}
  <SeriesBrowse books={books} guest={guest}/>
  {groups.length>0?<section className="rr-topic-index" aria-labelledby="rr-topic-index"><h2 id="rr-topic-index">{t("所有主题标签")}</h2><div>{groups.map(group=><a className="rr-button" href={catalogueHref({category:group.name})} key={group.name}>{group.name}<small>{group.books.length}</small></a>)}</div></section>:
   <div className="rr-empty"><Tag size={28}/><h2>{t("暂无专题")}</h2><p>{t("馆藏有主题标签后，会显示在这里。")}</p><a className="rr-button" href="#/catalogue"><BookOpen size={17}/>{t("返回找书")}</a></div>}
 </div>;
}
