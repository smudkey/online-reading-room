import {useSitePreferences} from './sitePreferences';
import {lazy,Suspense,useEffect,useMemo,useRef,useState} from 'react';
import {Heart,LibraryBig,X} from 'lucide-react';
import {api,go,notify,readBook,type Book,type Shelf} from './api';
import {Cover,Dialog,Empty,Loading} from './components';
import PageBoundary from './PageBoundary';
import type {AuthState} from './webTypes';
import {createSessionScope} from './webSession';
import {SiteHeader,SiteFooter} from './portal/PortalShell';
import Home from './portal/Home';
import {BookFinishedMark} from './portal/BookPresentation';
import {shelfBookTitle} from './bookTitle';
import {bookHref,readableVersion} from './catalogueModel';
import {readerReturn} from './readingDeskModel';
import AddExistingToShelf from './AddExistingToShelf';
import {nextReadingBook} from './shelfReadingOrder';
import {portalRoute} from './publicRoutes';
import {usePromotionRefresh} from './usePromotionRefresh';
import './shelfOrder.css';
import './web.css';
import './portal/readingRoom.css';
import './portal/membership.css';
import './portal/discoveryEnhancements.css';
const Account=lazy(()=>import('./WebAccount'));
const ShelfOrderEditor=lazy(()=>import('./ShelfOrderEditor'));
const Reader=lazy(()=>import('./Reader')),Notes=lazy(()=>import('./Notes')),Statistics=lazy(()=>import('./portal/WebReadingStats')),Membership=lazy(()=>import('./WebMembership')),Admin=lazy(()=>import('./WebAdmin'));
const Catalogue=lazy(()=>import('./portal/Catalogue')),BookDetails=lazy(()=>import('./portal/BookDetails')),Topics=lazy(()=>import('./portal/Topics')),Help=lazy(()=>import('./portal/Help')),GuestMembership=lazy(()=>import('./portal/GuestMembership')),WebAuth=lazy(()=>import('./WebAuth'));
const ReadingDesk=lazy(()=>import('./portal/ReadingDesk')),ShelfManager=lazy(()=>import('./ShelfManager'));
const AuthorIndex=lazy(()=>import('./portal/AuthorIndex'));
const Collections=lazy(()=>import('./portal/Collections'));
const BookRequests=lazy(()=>import('./portal/BookRequests'));
const Experience=lazy(()=>import('./portal/ReadingExperience'));
const noBooks:Book[]=[];

function routeHash(){return portalRoute(location);}
function routePath(hash:string){return hash.split('?')[0];}
function usePortalHash(){
 const [hash,setHash]=useState(routeHash),previous=useRef(hash);
 useEffect(()=>{
  const update=()=>{
   const next=routeHash();
   if(routePath(next)!==routePath(previous.current)&&!/^\/(login|register)(\?|$)/.test(next)&&next!==intendedPath(previous.current))window.scrollTo(0,0);
   previous.current=next;setHash(next);
  };
  window.addEventListener('hashchange',update);
  return()=>window.removeEventListener('hashchange',update);
 },[]);
 return hash;
}
function intendedPath(hash:string){
 const next=new URLSearchParams(hash.slice(routePath(hash).length+1)).get('next');
 return next&&/^\/(book\/[^/?#]+|read\/[^/?#]+\/[^/?#]+|library(?:\/[^/?#]+)?|catalogue|topics|authors|collections(?:\/[a-f0-9]{32})?|help|shelves|requests|membership|account|notes|statistics|experience|admin)(\?[^#]*)?$/.test(next)?next:undefined;
}
function loginDestination(){
 const current=routeHash(),pathname=routePath(current),next=intendedPath(current);
 if(next)return next;
 if(pathname==='/setup')return '/admin';
 return ['login','register','reset'].includes(pathname.slice(1))?'/library':current;
}
export default function WebApp(){
 const {t}=useSitePreferences();
 const [auth,setAuth]=useState<AuthState>(),[authError,setAuthError]=useState(''),[session]=useState(createSessionScope);
 const changingSession=useRef(false);
 const checkAuth=async()=>{
  if(changingSession.current)return;
  const current=session.beginAuthCheck();
  try{const result=await api<AuthState>('/auth/status');if(!current())return;session.setIdentity(result.authenticated?result.user?.id||null:null);setAuth(result);setAuthError('');}
  catch(e){if(current())setAuthError((e as Error).message);}
 };
 useEffect(()=>{void checkAuth();const handler=()=>void checkAuth();window.addEventListener('reader-auth',handler);return()=>{session.invalidate();window.removeEventListener('reader-auth',handler);};},[]);
 const completeLogin=async()=>{const destination=loginDestination();session.invalidate();setAuth(undefined);await checkAuth();if(routeHash()!==destination)location.replace('#'+destination);};
 const logout=async()=>{changingSession.current=true;session.invalidate();setAuth(undefined);setAuthError('');try{await api('/auth/logout','POST');changingSession.current=false;go('/library');await checkAuth();}catch(e){changingSession.current=false;setAuthError((e as Error).message);}};
 if(!auth)return <main className="auth-page rr-site-auth-loading"><Loading/>{authError&&<p role="alert" className="error">{authError}<button onClick={()=>void checkAuth()}>{t("重新连接")}</button></p>}</main>;
 if(!auth.authenticated||!auth.user)return <GuestApp auth={auth} onAuthenticated={completeLogin}/>;
 const current=session.capture();
 return <AuthenticatedApp key={auth.user.id} auth={auth} isCurrent={current} checkAuth={async()=>{if(current())await checkAuth();}} onLogout={async()=>{if(current())await logout();}}/>;
}

function GuestApp({auth,onAuthenticated}:{auth:AuthState;onAuthenticated:()=>Promise<void>}){
 const {t}=useSitePreferences();
 const hash=usePortalHash();
 const [books,setBooks]=useState<Book[]|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 useEffect(()=>{let active=true;api<{books:Book[]}>('/public/catalog').then(catalog=>{if(active){setBooks(catalog.books);setError('');}},e=>{if(active)setError(e.message);});return()=>{active=false;};},[revision]);
 usePromotionRefresh(books||noBooks,()=>setRevision(n=>n+1));
 const route=routePath(hash).split('/')[1];
 const privateRoute=['shelves','account','notes','statistics','experience','admin','read'].includes(route)||route==='library'&&routePath(hash)!=='/library';
 const authOpen=['login','register','reset','setup'].includes(route)||privateRoute;
 const initialize=route==='setup'&&auth.needs_setup;
 const returnPath=intendedPath(hash);
 const publicHash=authOpen?(returnPath&&/^\/(book\/[^/?]+|library|catalogue|topics|authors|collections(?:\/[a-f0-9]{32})?|requests|membership|help)$/.test(routePath(returnPath))?returnPath:'/library'):hash;
 const [,page,id]=routePath(publicHash).split('/'),current=books?.find(book=>book.id===id);
 const showLogin=(next=publicHash,register=false)=>go('/'+(register?'register':'login')+'?next='+encodeURIComponent(next));
 const promptForBook=(book:Book)=>showLogin(page==='book'?publicHash:bookHref(book,page==='catalogue'||page==='collections'?'#'+publicHash:undefined).slice(1));
 const actions={onRead:promptForBook,onAdd:promptForBook,onFavorite:promptForBook,onLater:async (book:Book)=>{promptForBook(book);return false;}};
 const published=books||noBooks;
 return <div className="library-portal"><SiteHeader books={published} guest route={page} onLogin={()=>showLogin()} onRegister={()=>showLogin(publicHash,true)} onSetup={auth.needs_setup?()=>go('/setup'):undefined}/>
  <main id="main-content" tabIndex={-1} className="portal-main"><PageBoundary resetKey={publicHash} onLibrary={()=>go('/library')}><Suspense fallback={<Loading/>}>
   {page==='membership'?<GuestMembership onLogin={()=>showLogin(publicHash)}/>:page==='help'?<Help hash={publicHash}/>:page==='requests'?<BookRequests hash={publicHash} guest/>:error?<div className="rr-wrap rr-empty" role="alert"><h1>{t("无法加载书库")}</h1><p>{error}</p><button className="rr-button" onClick={()=>{setError('');setRevision(n=>n+1);}}>{t("重新加载书库")}</button></div>:!books?<Loading/>:page==='topics'?<Topics books={published} guest/>:page==='collections'?<Collections books={published} hash={publicHash} id={id} guest onRead={promptForBook}/>:page==='authors'?<AuthorIndex books={published} guest/>:page==='book'?(current?<BookDetails key={current.id} hash={publicHash} book={current} books={published} guest {...actions}/>:<Empty title={t("图书暂不可用")}><button onClick={()=>go('/catalogue')}>{t("浏览全部图书")}</button></Empty>):page==='catalogue'?<Catalogue books={published} hash={publicHash} guest {...actions}/>:<Home books={published} hash={publicHash} guest {...actions}/>}
  </Suspense></PageBoundary></main><SiteFooter books={published}/>
  {authOpen&&<Suspense fallback={null}><Dialog className="portal-auth-modal" title={initialize?t("初始化在线阅览室"):t("账号与阅读")} onClose={()=>go(publicHash)}><WebAuth key={initialize?'setup':route} initialView={route==='register'?'register':'login'} auth={{...auth,needs_setup:initialize}} onAuthenticated={onAuthenticated}/></Dialog></Suspense>}
 </div>;
}

function AuthenticatedApp({auth,isCurrent,checkAuth,onLogout}:{auth:AuthState;isCurrent:()=>boolean;checkAuth:()=>Promise<void>;onLogout:()=>Promise<void>}){
 const {t}=useSitePreferences();
 const hash=usePortalHash();
 const [books,setBooks]=useState<Book[]>([]),[shelves,setShelves]=useState<Shelf[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[toast,setToast]=useState(''),[adding,setAdding]=useState<Book[]|null>(null),[confirmation,setConfirmation]=useState<{message:string;resolve:(value:boolean)=>void}|null>(null);
 const [shelfError,setShelfError]=useState('');
 const mounted=useRef(false),refreshRequest=useRef(0),confirmRef=useRef(confirmation);
 const active=()=>mounted.current&&isCurrent();
 const refresh=async()=>{
  if(!active())return;
  const request=++refreshRequest.current,current=()=>active()&&request===refreshRequest.current;
  await Promise.all([
   api<{books:Book[]}>('/books').then(library=>{if(current()){setBooks(library.books);setError('');}},e=>{if(current())setError(e.message);}).finally(()=>{if(current())setLoading(false);}),
   api<Shelf[]>('/shelves').then(list=>{if(current()){setShelves(list);setShelfError('');}},e=>{if(current())setShelfError(e.message);}),
  ]);
 };
 usePromotionRefresh(books,refresh);
 useEffect(()=>{mounted.current=true;void refresh();const t=(e:Event)=>{if(active())setToast((e as CustomEvent).detail);};const c=(e:Event)=>{const value=(e as CustomEvent).detail;if(!active()){value.resolve(false);return;}confirmRef.current=value;setConfirmation(value);};window.addEventListener('reader-toast',t);window.addEventListener('reader-confirm',c);return()=>{mounted.current=false;refreshRequest.current++;confirmRef.current?.resolve(false);confirmRef.current=null;window.removeEventListener('reader-toast',t);window.removeEventListener('reader-confirm',c);};},[]);
 useEffect(()=>{if(toast){const timer=setTimeout(()=>setToast(''),6000);return()=>clearTimeout(timer);}},[toast]);
 const path=hash.split('?')[0].split('/'),route=path[1],current=books.find(book=>book.id===path[2]),isAdmin=auth.user?.role==='admin',isReader=route==='read';
 useEffect(()=>{const focus=()=>void checkAuth().then(()=>{if(active())void refresh();});window.addEventListener('focus',focus);return()=>window.removeEventListener('focus',focus);},[]);
 const selectedShelf=route==='library'?shelves.find(s=>s.id===path[2]):undefined;
 const routeParams=new URLSearchParams(hash.split('?')[1]||'');
 const requestedShelf=routeParams.get('shelf'),readingShelf=current&&requestedShelf?shelves.find(s=>s.id===requestedShelf&&s.book_ids.includes(current.id)):undefined;
 const next=readingShelf&&current?nextReadingBook(readingShelf.book_ids,current.id,books):undefined;
 const shelfReading=readingShelf?{name:readingShelf.name,next:next?{title:next.book.title,position:next.position,open:()=>readBook(next.book,readingShelf.id)}:undefined}:undefined;
 const counts={books:books.length,files:books.reduce((n,b)=>n+b.versions.length,0),archives:0};
 const published=useMemo(()=>books.filter(book=>book.access?.published&&!book.removed),[books]);
 const bookIds=useMemo(()=>new Set(books.map(book=>book.id)),[books]);
 const finishConfirm=(value:boolean)=>{confirmRef.current?.resolve(value);confirmRef.current=null;setConfirmation(null);};
 const saveState=(book:Book,patch:{favorite?:boolean;status?:string})=>{void api('/books/'+book.id+'/state','PATCH',patch).then(refresh).catch(e=>notify(e.message));};
 const toggleLater=async(book:Book)=>{
  const wanted=!book.read_later_at;
  try{
   const state=await api<{read_later_at:string|null}>('/books/'+book.id+'/state','PATCH',{read_later:wanted});
   if(!active())return false;
   setBooks(items=>items.map(item=>item.id===book.id?{...item,read_later_at:state.read_later_at}:item));
   void refresh();
   notify(wanted?'已加入稍后读':'已从稍后读移除');
   return true;
  }catch(e){if(active())notify((e as Error).message);return false;}
 };
 const actions={onRead:(b:Book,vid?:string,restart=false)=>readBook(b,readingShelf?.id,vid,restart,readerReturn(hash)),onAdd:(b:Book)=>setAdding([b]),onFavorite:(b:Book)=>saveState(b,{favorite:!b.favorite}),onLater:toggleLater};
 const destination=readerReturn(routeParams.get('return'))||'/library'+(readingShelf?'/'+readingShelf.id:'');
 const exitLabel=destination.startsWith('/shelves')?'返回我的阅读':destination.startsWith('/catalogue')?'返回找书':destination.startsWith('/book/')?'返回图书详情':destination.startsWith('/collections/')?'返回书单':undefined;
 const exitReader=()=>go(destination);
 const readerView=<PageBoundary resetKey={hash} onLibrary={exitReader}><Suspense fallback={<Loading/>}>{loading?<Loading/>:current?<Reader administrative={isAdmin} key={path[3]+':'+current.access?.can_read_full} book={current} versionId={path[3]||readableVersion(current)?.id||''} shelfReading={shelfReading} exitLabel={exitLabel} onExit={exitReader} onChange={()=>void refresh()}/>:<Empty title={t("图书暂不可用")}><p>{t("图书可能已下架，或当前账号没有访问权限。")}</p><button onClick={exitReader}>{t("返回")}</button></Empty>}</Suspense></PageBoundary>;
 const shelfManager=<ShelfManager embedded shelves={shelves} count={s=>s.book_ids.filter(id=>bookIds.has(id)).length} onCreate={()=>setAdding([])} onRefresh={refresh} onChange={setShelves}/>;
 return <>{isReader?readerView:<div className="library-portal"><SiteHeader books={published} guest={false} user={auth.user} vip={auth.membership?.active} route={route} onLogout={onLogout}/><main id="main-content" tabIndex={-1} className="portal-main">{error&&<div className="connection-error" role="alert">{error}<button onClick={()=>void refresh()}>{t("重新加载")}</button></div>}{shelfError&&(route==='shelves'||route==='library'&&path[2])&&<div className="connection-error" role="alert">{t("个人书单暂时无法加载。")}<button onClick={()=>void refresh()}>{t("重新加载")}</button></div>}<PageBoundary resetKey={hash} onLibrary={()=>go('/library')}><Suspense fallback={<Loading/>}>
 {route==='experience'?<Experience/>:route==='membership'?<Membership hash={hash} onChange={()=>void checkAuth().then(()=>{if(active())void refresh();})}/>:route==='help'?<Help hash={hash}/>:route==='requests'?<BookRequests hash={hash}/>:route==='account'?<Account auth={auth} hash={hash} onChange={checkAuth} onLogout={onLogout}/>:loading?<Loading/>:route==='admin'?(isAdmin?<div lang="zh-CN"><Admin hash={hash} books={books} onChange={()=>void refresh()}/></div>:<Empty title={t("需要管理员权限")}><button onClick={()=>go('/library')}>{t("返回书库")}</button></Empty>):route==='notes'?<Notes books={books}/>:route==='statistics'?<Statistics counts={counts}/>:route==='shelves'?<ReadingDesk books={published} shelfCount={shelves.length} hash={hash} {...actions} shelves={shelfManager}/>:route==='topics'?<Topics books={published}/>:route==='collections'?<Collections books={published} hash={hash} id={path[2]} onRead={actions.onRead} onCopied={()=>void refresh()}/>:route==='authors'?<AuthorIndex books={published}/>:route==='book'?(current?<BookDetails key={current.id} hash={hash} book={current} books={published} {...actions} onState={saveState}/>:<Empty title={t("图书暂不可用")}><button onClick={()=>go('/library')}>{t("返回书库")}</button></Empty>):selectedShelf?<ReaderLibrary books={books} shelf={selectedShelf} filter={path[2]} onAdd={actions.onAdd} onRefresh={refresh}/>:route==='catalogue'?<Catalogue books={published} hash={hash} {...actions}/>:<Home books={published} hash={hash} {...actions}/>}
 </Suspense></PageBoundary></main><SiteFooter books={published}/></div>}
 {adding&&<WebShelfDialog books={adding} shelves={adding.length?shelves:[]} onSaved={()=>void refresh()} onClose={()=>setAdding(null)}/>} {confirmation&&<Dialog title={t("确认操作")} onClose={()=>finishConfirm(false)}><p>{t(confirmation.message)}</p><div className="row wrap"><button onClick={()=>finishConfirm(false)}>{t("返回")}</button><button className="primary" onClick={()=>finishConfirm(true)}>{t("确认操作")}</button></div></Dialog>}{toast&&<div className="toast" role="status">{t(toast)}<button aria-label={t("关闭提示")} onClick={()=>setToast('')}><X size={16}/></button></div>}</>;
}

function AccessBadge({book}:{book:Book}){
 const {t}=useSitePreferences();return <span className={'web-badge '+(book.access?.mode==='vip'?'vip':'free')}>{book.access?.mode==='vip'?'VIP':t("免费")}</span>;}
function ReaderLibrary({books,shelf,filter,onAdd,onRefresh}:{books:Book[];shelf?:Shelf;filter?:string;onAdd:(book:Book)=>void;onRefresh:()=>Promise<void>}){
 const {t}=useSitePreferences();
 const [query,setQuery]=useState(''),[kind,setKind]=useState('all'),[limit,setLimit]=useState(24),[ordering,setOrdering]=useState(false),[choosing,setChoosing]=useState(false);
 const q=query.trim().toLowerCase(),selected=books.filter(book=>(!shelf||shelf.book_ids.includes(book.id))&&(!q||(book.title+' '+book.author+' '+book.tags.join(' ')).toLowerCase().includes(q))&&(kind==='all'||kind==='favorite'&&book.favorite||kind==='reading'&&book.status==='reading'||kind==='finished'&&book.status==='finished'||kind===book.access?.mode));
 const list=shelf?[...selected].sort((a,b)=>shelf.book_ids.indexOf(a.id)-shelf.book_ids.indexOf(b.id)):selected;
 useEffect(()=>setLimit(24),[query,kind,filter]);
 return <section className="page web-reader-library"><header className="page-heading"><h1>{shelf?.name||t("发现下一本好书")}</h1><div className="row wrap"><span className="muted fine">{selected.length} {t("本图书")}</span>{shelf&&<><button onClick={()=>setChoosing(true)}>{t("从书库添加")}</button><button disabled={list.length<2} onClick={()=>setOrdering(true)}>{t("调整阅读顺序")}</button></>}</div></header>{!shelf&&<p className="muted web-library-intro">{t("从书库中挑一本开始阅读。笔记、收藏和进度会保存在自己的账号中。")}</p>}<div className="web-toolbar"><label className="web-search">{t("搜索图书")}<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t("书名、作者或标签")}/></label><label>{t("筛选")}<select value={kind} onChange={e=>setKind(e.target.value)}><option value="all">{t("全部图书")}</option><option value="free">{t("免费图书")}</option><option value="vip">{t("VIP 图书")}</option><option value="favorite">{t("我的收藏")}</option><option value="reading">{t("正在阅读")}</option><option value="finished">{t("已看完")}</option></select></label></div>{!list.length?<Empty title={books.length?t("没有符合条件的图书"):t("书库正在准备中")}><p>{books.length?t("试试其他关键词或筛选条件。"):t("管理员发布图书后，会显示在这里。")}</p></Empty>:<div className="book-grid web-book-grid">{list.slice(0,limit).map(book=><article className="book-card" key={book.id}><a href={'#/book/'+book.id+(shelf?'?shelf='+encodeURIComponent(shelf.id):'')} aria-label={t("查看《")+book.title+t("》详情")}><Cover book={book} displayTitle={shelfBookTitle(book.title)}/><strong className="book-title" title={book.title}>{shelfBookTitle(book.title)}</strong></a><p className="muted author">{book.author||t("作者待补充")}</p><div className="row web-book-meta"><AccessBadge book={book}/><span className="muted fine">{[...new Set(book.versions.map(v=>v.format.toUpperCase()))].join(' / ')}</span></div><div className="web-book-actions">{book.status==='finished'?<BookFinishedMark/>:<button className="text-button" onClick={()=>readBook(book,shelf?.id)}>{book.access?.can_read_full===false?t("开始试读"):book.progress?t("继续阅读"):t("开始阅读")}</button>}<button className="icon-button" aria-label={book.favorite?t("取消收藏 ")+book.title:t("收藏 ")+book.title} onClick={()=>void api('/books/'+book.id+'/state','PATCH',{favorite:!book.favorite}).then(onRefresh).catch(e=>notify(e.message))}><Heart size={18} fill={book.favorite?'currentColor':'none'}/></button><button className="icon-button" aria-label={t("将 ")+book.title+t(" 加入书单")} onClick={()=>onAdd(book)}><LibraryBig size={18}/></button></div></article>)}</div>}{list.length>limit&&<button className="web-load-more" onClick={()=>setLimit(n=>n+24)}>{t("再看 24 本")}</button>}{ordering&&shelf&&<Suspense fallback={<Loading/>}><ShelfOrderEditor shelf={shelf} books={books} statusNames={{to_read:t("待读"),reading:t("在读"),finished:t("已读")}} onSaved={()=>{setOrdering(false);void onRefresh();}} onClose={()=>setOrdering(false)}/></Suspense>}{choosing&&shelf&&<AddExistingToShelf books={books} shelf={shelf} onSaved={()=>void onRefresh()} onClose={()=>setChoosing(false)}/>}</section>;
}

function WebShelfDialog({books,shelves,onSaved,onClose}:{books:Book[];shelves:Shelf[];onSaved:()=>void;onClose:()=>void}){
 const {t}=useSitePreferences();
 const [target,setTarget]=useState('new'),[name,setName]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 return <Dialog title={books.length?t("加入书单"):t("新建书单")} onClose={()=>!busy&&onClose()}><form className="web-settings-form" onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{const book_ids=books.map(b=>b.id);if(target==='new')await api('/shelves','POST',{name:name.trim(),book_ids});else await api('/shelves/'+target+'/books','POST',{book_ids});onSaved();onClose();notify(target==='new'?'书单已创建':'已加入书单');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>{shelves.length>0&&<label>{t("加入书单")}<select value={target} onChange={e=>setTarget(e.target.value)}><option value="new">{t("新建书单")}</option>{shelves.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}{target==='new'&&<label>{t("书单名称")}<input value={name} onChange={e=>setName(e.target.value)} maxLength={100} required placeholder={t("例如：周末阅读")} autoFocus/></label>}{books.length>0&&<p className="muted">{t("将《")}{books[0].title}{t("》加入书单。")}</p>}{error&&<p className="error" role="alert">{error}</p>}<div className="row wrap"><button type="button" disabled={busy} onClick={onClose}>{t("返回")}</button><button className="primary" disabled={busy}>{busy?t("正在保存…"):target==='new'?t("创建书单"):t("加入书单")}</button></div></form></Dialog>;
}
