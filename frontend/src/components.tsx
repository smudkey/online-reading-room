import {useSitePreferences} from './sitePreferences';
import {useEffect,useId,useRef,useState,type MouseEvent,type ReactNode} from 'react';
import {X,BookOpen} from 'lucide-react';
import type {Book} from './api';
import {coverImageRequest} from './bookCover';
import './bookCover.css';
export function IconButton({label,children,onClick,active=false}:{label:string;children:ReactNode;onClick:()=>void;active?:boolean}){return <button className={'icon-button '+(active?'active':'')} aria-label={label} title={label} onClick={onClick}>{children}</button>;}
const coverColors=['#285C69','#364B77','#6A4D41','#3E6662','#53627B'];
export function Cover({book,small=false,src,publicCover=false,displayTitle=book.title}:{book:Book;small?:boolean;src?:string|null;publicCover?:boolean;displayTitle?:string}){
 const {t}=useSitePreferences();
 let tone=0;
 for(const char of book.title)tone=(tone+char.charCodeAt(0))%coverColors.length;
 const request=coverImageRequest(book,src,0,publicCover);
 return <div className={'cover'+(small?' small':'')} style={{background:coverColors[tone]}} role="img" aria-label={book.title+t("，封面")}>
  <strong aria-hidden="true">{displayTitle}</strong><span aria-hidden="true">{book.author||t("作者待补充")}</span>
  {request&&<CoverPicture key={request.url} book={book} src={src} publicCover={publicCover}/>}
 </div>;
}
function CoverPicture({book,src,publicCover}:{book:Book;src?:string|null;publicCover:boolean}){
 const slot=useRef<HTMLDivElement>(null);
 const [near,setNear]=useState(false),[started,setStarted]=useState(false),[shown,setShown]=useState(false);
 const [attempt,setAttempt]=useState(0),[failed,setFailed]=useState(false);
 const request=coverImageRequest(book,src,attempt,publicCover);
 const retryAfter=request?.retryAfterMs;
 useEffect(()=>{
  const element=slot.current;
  if(!element||shown)return;
  if(typeof IntersectionObserver==='undefined'){setNear(true);setStarted(true);return;}
  const observer=new IntersectionObserver(([entry])=>{
   setNear(entry.isIntersecting);
   if(entry.isIntersecting)setStarted(true);
  },{rootMargin:'120px'});
  observer.observe(element);
  return()=>observer.disconnect();
 },[shown]);
 useEffect(()=>{
  if(!near||!failed||retryAfter===undefined)return;
  const timer=setTimeout(()=>{setFailed(false);setAttempt(value=>value+1);},retryAfter);
  return()=>clearTimeout(timer);
 },[near,failed,retryAfter]);
 return <div ref={slot} className="cover-picture" aria-hidden="true">
  {started&&!failed&&request&&<img key={request.url} src={request.url} alt="" data-loaded={shown} decoding="async" onLoad={()=>setShown(true)} onError={()=>setFailed(true)}/>}
 </div>;
}
export function Empty({title,children}:{title:string;children?:ReactNode}){return <div className="empty"><BookOpen size={36}/><h2>{title}</h2><div>{children}</div></div>;}
export function Dialog({title,children,onClose,className,closeOnBackdrop=false}:{title:string;children:ReactNode;onClose:()=>void;className?:string;closeOnBackdrop?:boolean}){
 const {t}=useSitePreferences();
 const ref=useRef<HTMLDialogElement>(null),titleId=useId(),backdropStart=useRef(false);
 const outside=(event:MouseEvent<HTMLDialogElement>)=>{
  if(event.target!==event.currentTarget)return false;
  const {left,top,right,bottom}=event.currentTarget.getBoundingClientRect();
  return event.clientX<left||event.clientX>=right||event.clientY<top||event.clientY>=bottom;
 };
 useEffect(()=>{
  const dialog=ref.current!;
  dialog.showModal();
  dialog.querySelector<HTMLElement>('[data-dialog-initial-focus]')?.focus({preventScroll:true});
  return()=>dialog.close();
 },[]);
 return <dialog ref={ref} className={className} aria-labelledby={titleId} onCancel={event=>{event.preventDefault();onClose();}}
  onPointerDown={closeOnBackdrop?event=>{backdropStart.current=event.isPrimary&&event.button===0&&outside(event);}:undefined}
  onPointerCancel={closeOnBackdrop?()=>{backdropStart.current=false;}:undefined}
  onClick={closeOnBackdrop?event=>{
   const dismiss=backdropStart.current&&outside(event);backdropStart.current=false;
   if(dismiss)onClose();
  }:undefined}>
  <header><h2 id={titleId}>{title}</h2><IconButton label={t("关闭")} onClick={onClose}><X size={20}/></IconButton></header>{children}
 </dialog>;
}
export function Loading(){
 const {t}=useSitePreferences();return <div className="loading" role="status">{t("正在载入…")}</div>;}
