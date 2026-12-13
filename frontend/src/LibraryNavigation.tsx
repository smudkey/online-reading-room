import {Archive,Heart,Plus,Settings,Sparkles} from 'lucide-react';
import NavGlyph from './NavGlyph';
import type {Book,Shelf} from './api';
import {statusNames} from './Library';
import './libraryNavigation.css';

const icons:Record<string,string>={to_read:'📚',reading:'📖',finished:'✅'};

export function ReadingNavigation({books,filter,wishlist,wishCount}:{books:Book[];filter?:string;wishlist:boolean;wishCount:number}){
 const current=(selected:boolean)=>selected?'page':undefined;
 return <>
  <h2 className="sidebar-reading-title">阅读</h2>
  <nav className="sidebar-reading" aria-label="阅读分类">
   {Object.entries(statusNames).map(([id,name])=><a key={id} href={'#/library/'+id} aria-current={current(filter===id)} className={filter===id?'active':undefined}>
    <span className="sidebar-reading-emoji" aria-hidden="true">{icons[id]}</span><span>{name}</span><small>{books.filter(b=>b.status===id).length}</small>
   </a>)}
   <a href="#/library/favorite" aria-current={current(filter==='favorite')} className={filter==='favorite'?'active':undefined}><NavGlyph icon={Heart} tone="favorite"/><span>收藏</span><small>{books.filter(b=>b.favorite).length}</small></a>
   <a href="#/wishlist" aria-current={current(wishlist)} className={wishlist?'active':undefined}><NavGlyph icon={Sparkles} tone="wish"/><span>心愿单</span><small>{wishCount}</small></a>
  </nav>
 </>;
}

export function SidebarTools({removed,showRemoved,settings}:{removed:number;showRemoved:boolean;settings:boolean}){
 return <nav className="sidebar-tools" aria-label="书库管理">
  <a href="#/library/removed" aria-current={showRemoved?'page':undefined} className={showRemoved?'active':undefined}><NavGlyph icon={Archive} tone="archive"/>
   <span>已移出</span><small>{removed}</small></a>
  <a href="#/settings" aria-current={settings?'page':undefined} className={settings?'active':undefined}><NavGlyph icon={Settings} tone="settings"/><span>设置</span></a>
 </nav>;
}

export function ShelfNavigation({shelves,filter,managing,count,onCreate}:{shelves:Shelf[];filter?:string;managing:boolean;count:(s:Shelf)=>number;onCreate:()=>void}){
 return <section className="sidebar-shelves" aria-labelledby="sidebar-shelves-title">
  <div className="sidebar-shelf-heading">
   <h2 id="sidebar-shelves-title">我的书单</h2>
   <a className="sidebar-shelf-action" href="#/shelves" aria-label="管理书单" aria-current={managing?'page':undefined}>管理</a>
   <button className="sidebar-shelf-action" type="button" aria-label="新建书单" title="新建书单" onClick={onCreate}><NavGlyph icon={Plus} tone="shelves"/></button>
  </div>
  <nav className="sidebar-shelf-list" aria-labelledby="sidebar-shelves-title">
   {shelves.length?shelves.map(shelf=><a key={shelf.id} href={'#/library/'+shelf.id} className={filter===shelf.id?'active':undefined}
    aria-current={filter===shelf.id?'page':undefined}><span>{shelf.name}</span><small>{count(shelf)}</small></a>):
    <p className="sidebar-shelf-empty">还没有自建书单</p>}
  </nav>
 </section>;
}
