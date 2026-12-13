import {useSitePreferences} from '../sitePreferences';
import {Bookmark,BookOpen,Check,FolderPlus,LockKeyhole} from 'lucide-react';
import type {Book} from '../api';
import {bookHref,formatLabel,readableVersion} from '../catalogueModel';
import {Cover} from '../components';
import ReadLaterButton from './ReadLaterButton';
import {publicPortalHref} from '../publicRoutes';
import {promotionDays} from '../bookPromotion';
import {shelfBookTitle} from '../bookTitle';

export type BookActions={
 onRead:(book:Book,versionId?:string,restart?:boolean)=>void;
 onAdd:(book:Book)=>void;
 onFavorite:(book:Book)=>void;
 onLater:(book:Book)=>Promise<boolean>;
};

export const bookFormats=(book:Book)=>[...new Set(book.versions.map(v=>v.format.toUpperCase()))];
export function PortalCover({book,guest=false,compact=false}:{book:Book;guest?:boolean;compact?:boolean}){
 return <Cover book={book} publicCover={guest} displayTitle={compact?shelfBookTitle(book.title):undefined}/>;
}
export function AccessTag({book}:{book:Book}){
 const {t}=useSitePreferences();
 const vip=book.access?.mode==='vip';
 const until=book.access?.free_until,days=!vip&&until?promotionDays(until):0;
 if(days>0)return <span className="rr-tag rr-tag-free">{t('限时免费 · 剩 {days} 天',{days})}</span>;
 return <span className={'rr-tag '+(vip?'rr-tag-vip':'rr-tag-free')}>{vip?<><LockKeyhole size={12} aria-hidden="true"/> VIP</>:t("免费")}</span>;
}
export function BookFinishedMark(){
 const {t}=useSitePreferences();
 return <span className="rr-book-finished"><Check size={14} aria-hidden="true"/>{t("已看完")}</span>;
}
export const canRestartFinishedBook=(book:Book,guest=false)=>!guest&&book.status==='finished'&&book.access?.can_read_full!==false;
export function readLabel(book:Book,guest=false){
 if(guest)return '登录阅读';
 if(book.access?.mode==='vip'&&!book.access.can_read_full)return '在线试读';
 if(canRestartFinishedBook(book))return '重新阅读';
 return book.progress?'继续阅读':'开始阅读';
}
export function BookCard({book,guest,from,onRead,onAdd,onFavorite,onLater}:{book:Book;guest:boolean;from?:string}&BookActions){
 const {t}=useSitePreferences();
 const href=guest?publicPortalHref(bookHref(book,from)):bookHref(book,from),version=readableVersion(book);
 return <article className="rr-book-card">
  <a href={href} className="rr-cover-link" aria-label={t("查看《")+book.title+t("》详情")} tabIndex={-1}><PortalCover book={book} guest={guest} compact/></a>
  <div className="rr-book-body">
   <div className="rr-book-meta"><AccessTag book={book}/><span>{bookFormats(book).map(formatLabel).join(' / ')||t("未标注格式")}</span></div>
   <h3><a href={href} aria-label={book.title} title={book.title}>{shelfBookTitle(book.title)}</a></h3>
   <p>{book.author||book.publisher||t("作者待补充")}</p>
   <div className="rr-book-actions">
    {!guest&&book.status==='finished'?<BookFinishedMark/>:version?<button type="button" className="rr-link" onClick={()=>onRead(book,version.id)}><BookOpen size={16} aria-hidden="true"/>{t(readLabel(book,guest))}</button>:<span className="rr-unavailable">{t("暂无可读版本")}</span>}
    {!guest&&<div className="rr-card-tools">
     <ReadLaterButton book={book} iconOnly onToggle={onLater}/>
     <button type="button" className="rr-icon-button" aria-label={(book.favorite?t("取消收藏"):t("收藏"))+'《'+book.title+'》'} aria-pressed={book.favorite} title={book.favorite?t("取消收藏"):t("收藏")} onClick={()=>onFavorite(book)}><Bookmark size={18} fill={book.favorite?'currentColor':'none'}/></button>
     <button type="button" className="rr-icon-button" aria-label={t("将《")+book.title+t("》加入书单")} title={t("加入书单")} onClick={()=>onAdd(book)}><FolderPlus size={18}/></button>
    </div>}
   </div>
  </div>
 </article>;
}
