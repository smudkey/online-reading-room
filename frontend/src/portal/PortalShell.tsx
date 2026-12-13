import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {ArrowUpRight,BookOpen,ChevronDown,LogOut,Menu,Search,X} from 'lucide-react';
import type {Book} from '../api';
import type {WebUser} from '../webTypes';
import {AccountAvatar,MemberMark} from './AccountIdentity';
import {useSitePreferences} from '../sitePreferences';
import SiteThemePicker from './SiteThemePicker';
import SiteLanguagePicker from './SiteLanguagePicker';
import {publicPortalHref} from '../publicRoutes';

const QuickSearch=lazy(()=>import('./QuickSearch'));
const navItems=[['/library','首页'],['/catalogue','找书'],['/topics','专题'],['/shelves','我的阅读'],['/membership','会员中心']] as const;

function Brand(){
 const {t}=useSitePreferences();return <a className="rr-brand" href="/" aria-label={t("在线阅览室首页")}><span aria-hidden="true"><BookOpen size={23} strokeWidth={1.85}/></span>{t("在线阅览室")}</a>;}

export function SiteHeader({books,guest,user,vip=false,route,onLogout,onLogin,onRegister,onSetup}:{books:Book[];guest:boolean;user?:WebUser;vip?:boolean;route:string;onLogout?:()=>Promise<void>;onLogin?:()=>void;onRegister?:()=>void;onSetup?:()=>void}){
 const {t}=useSitePreferences();
 const [menu,setMenu]=useState(false),[search,setSearch]=useState(false);
 const searchTrigger=useRef<HTMLButtonElement>(null),mobileTrigger=useRef<HTMLButtonElement>(null),userMenu=useRef<HTMLDetailsElement>(null);
 useEffect(()=>{setMenu(false);setSearch(false);if(userMenu.current)userMenu.current.open=false;},[route]);
 useEffect(()=>{
  const keys=(event:KeyboardEvent)=>{
   if(event.key.toLowerCase()==='k'&&(event.ctrlKey||event.metaKey)&&!event.altKey&&!document.querySelector('dialog[open]')){
    event.preventDefault();setMenu(false);setSearch(true);
   }
   if(event.key==='Escape'){
    if(userMenu.current?.open){userMenu.current.open=false;userMenu.current.querySelector('summary')?.focus();}
    else if(menu){setMenu(false);mobileTrigger.current?.focus();}
   }
  };
  const closeUser=(event:PointerEvent)=>{if(userMenu.current?.open&&event.target instanceof Node&&!userMenu.current.contains(event.target))userMenu.current.open=false;};
  window.addEventListener('keydown',keys);
  window.addEventListener('pointerdown',closeUser);
  return()=>{window.removeEventListener('keydown',keys);window.removeEventListener('pointerdown',closeUser);};
 },[menu]);
 return <>
  <a className="rr-skip" href="#main-content" onClick={e=>{e.preventDefault();document.getElementById('main-content')?.focus();}}>{t("跳到正文")}</a>
  <header className="rr-header">
   <div className="rr-wrap rr-header-row">
    <Brand/>
    <nav id="rr-navigation" className={'rr-navigation'+(menu?' is-open':'')} aria-label={t("主导航")}>
     {navItems.map(([path,label])=><a key={path} href={publicPortalHref(path)} aria-current={route===path.slice(1)||route==='book'&&path==='/catalogue'?'page':(route==='authors'||route==='collections')&&path==='/topics'?'location':undefined} onClick={()=>setMenu(false)}>{t(label)}</a>)}
     <a className="rr-mobile-help" href="/help" onClick={()=>setMenu(false)}>{t("帮助中心")}</a>
     {menu&&<div className="rr-nav-preferences"><SiteThemePicker mobile/><SiteLanguagePicker mobile/></div>}
     {guest&&<div className="rr-mobile-auth"><button className="rr-button" onClick={()=>{setMenu(false);onLogin?.();}}>{t("登录")}</button><button className="rr-button rr-primary" onClick={()=>{setMenu(false);onRegister?.();}}>{t("注册")}</button>{onSetup&&<button className="rr-button" onClick={()=>{setMenu(false);onSetup();}}>{t("首次设置")}</button>}</div>}
    </nav>
    <div className="rr-header-tools">
     <button ref={searchTrigger} className="rr-search-trigger" type="button" aria-label={t("快速找书")} aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" onClick={()=>{setMenu(false);setSearch(true);}}><Search size={19}/><span>{t("快速找书")}</span><kbd aria-hidden="true">Ctrl K</kbd></button>
     <SiteThemePicker key={'theme-'+route}/>
     <SiteLanguagePicker key={'language-'+route}/>
     {user?<details ref={userMenu} className="rr-user-menu">
       <summary aria-label={t("账号菜单：")+user.username+(vip?t("，VIP 会员"):'')}><AccountAvatar revision={user.avatar_revision}/><span className="rr-user-name">{user.username}</span>{vip&&<MemberMark/>}<ChevronDown size={14} aria-hidden="true"/></summary>
       <div onClick={()=>{if(userMenu.current)userMenu.current.open=false;}}><a href="#/account">{t("我的账号")}</a><a href="#/experience">{t("阅读成长")}</a><a href="#/account?tab=orders">{t("我的订单")}</a><a href="#/shelves?tab=later">{t("稍后读")}</a><a href="#/shelves?tab=favorites">{t("我的收藏")}</a><a href="#/notes">{t("阅读笔记")}</a><a href="#/requests">{t("我的推荐")}</a><a href="#/statistics">{t("阅读统计")}</a>{user.role==='admin'&&<a href="#/admin">{t("管理后台")}</a>}{onLogout&&<button type="button" className="rr-sign-out" onClick={()=>void onLogout()}><LogOut size={15} aria-hidden="true"/>{t("退出登录")}</button>}</div>
      </details>:<div className="rr-auth-actions"><button onClick={onLogin} className="rr-link">{t("登录")}</button><button onClick={onRegister} className="rr-button rr-primary">{t("注册")}</button>{onSetup&&<button className="rr-link" onClick={onSetup}>{t("首次设置")}</button>}</div>}
     <button ref={mobileTrigger} className="rr-mobile-menu rr-icon-button" type="button" aria-label={menu?t("关闭菜单"):t("打开菜单")} aria-expanded={menu} aria-controls="rr-navigation" onClick={()=>setMenu(value=>!value)}>{menu?<X size={21}/>:<Menu size={21}/>}</button>
    </div>
   </div>
  </header>
  {search&&<Suspense fallback={null}><QuickSearch books={books} guest={guest} onClose={()=>{
   setSearch(false);
   requestAnimationFrame(()=>{if(!document.querySelector('dialog[open]'))searchTrigger.current?.focus({preventScroll:true});});
  }}/></Suspense>}
 </>;
}

export function SiteFooter({books}:{books:Book[]}){
 const {t,locale}=useSitePreferences();
 return <footer className="rr-footer"><div className="rr-wrap rr-footer-inner"><div><Brand/><p>{t("馆藏 {count} 本",{count:books.length.toLocaleString(locale)})}</p></div><nav aria-label={t("页脚导航")}><a href="/catalogue">{t("全部图书")}</a><a href="#/requests">{t("推荐馆藏")}</a><a href="#/membership">{t("会员中心")}</a><a href="/help">{t("阅读帮助")} <ArrowUpRight size={15} aria-hidden="true"/></a></nav></div></footer>;
}
