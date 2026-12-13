import {useEffect,useId,useRef,useState} from 'react';
import {ArrowRight,ArrowUpRight,Megaphone,X} from 'lucide-react';
import {api} from '../api';
import {useSitePreferences} from '../sitePreferences';
import './siteNotices.css';

export type NoticeKind='announcement'|'ad';
export type NoticePlacement='home'|'catalogue';
export type PublicNotice={id:string;revision:number;kind:NoticeKind;title:string;body:string;cta_label:string;cta_url:string;has_image:boolean};
type PublicNotices={announcement:PublicNotice|null;ad:PublicNotice|null};

const endpoint='/public/notices';
const dismissKey='nas-reader.site-notices.dismissed.v1';
const dismissLimit=80;

function dismissed(){
 try{
  const value:unknown=JSON.parse(localStorage.getItem(dismissKey)||'[]');
  return new Set(Array.isArray(value)?value.filter((item):item is string=>typeof item==='string').slice(-dismissLimit):[]);
 }catch{return new Set<string>();}
}

export function useSiteNotices(placement:NoticePlacement,guest:boolean){
 const {locale}=useSitePreferences();
 const query=endpoint+'?'+new URLSearchParams({placement,locale});
 const key=query+':'+guest;
 const [state,setState]=useState<{key:string;items:PublicNotices}>();
 useEffect(()=>{
  let live=true,timer:number|undefined,running=false;
  const load=async()=>{
   if(running)return;
   running=true;
   window.clearTimeout(timer);
   try{const items=await api<PublicNotices>(query,'GET',undefined,{timeoutMs:10000});if(live)setState({key,items});}
   catch{if(live)setState(undefined);}
   finally{
    running=false;
    if(live)timer=window.setTimeout(()=>{if(!document.hidden)void load();},60000);
   }
  };
  const awake=()=>{if(!document.hidden)void load();};
  void load();
  document.addEventListener('visibilitychange',awake);window.addEventListener('focus',awake);
  return()=>{live=false;window.clearTimeout(timer);document.removeEventListener('visibilitychange',awake);window.removeEventListener('focus',awake);};
 },[query,key]);
 return state?.key===key?state.items:undefined;
}

export function NoticeCard({content,preview=false,imageSrc,onDismiss}:{content:Pick<PublicNotice,'kind'|'title'|'body'|'cta_label'|'cta_url'>;preview?:boolean;imageSrc?:string;onDismiss?:()=>void}){
 const {t}=useSitePreferences();
 const title=useId();
 const ad=content.kind==='ad';
 const external=content.cta_url.startsWith('https://');
 const icon=external?<ArrowUpRight size={16} aria-hidden="true"/>:<ArrowRight size={16} aria-hidden="true"/>;
 const details=<><strong id={title}>{content.title}</strong><p>{content.body}</p></>;
 const action=content.cta_label&&content.cta_url&&(preview?<span className="rr-button rr-notice-cta">{content.cta_label}{icon}</span>:
  <a className="rr-button rr-notice-cta" href={content.cta_url} target={external?'_blank':undefined}
   rel={external?(ad?'sponsored noopener noreferrer':'noopener noreferrer'):undefined}>{content.cta_label}{icon}</a>);
 if(ad)return <aside className="rr-site-ad" aria-labelledby={title}>
  <span className="rr-notice-label">{t('广告')}</span>
  <div className="rr-notice-ad-body">
   {imageSrc&&<img src={imageSrc} alt="" width="256" height="144" loading={preview?'eager':'lazy'} decoding="async"/>}
   <div className="rr-notice-text">{details}</div>
   {action}
  </div>
 </aside>;
 return <aside className="rr-site-announcement" aria-labelledby={title}>
  <span className="rr-notice-label"><Megaphone size={18} aria-hidden="true"/>{t('站点公告')}</span>
  <div className="rr-notice-text">{details}</div>
  {action}
  {onDismiss&&<button type="button" className="rr-icon-button rr-notice-dismiss" aria-label={t('关闭公告')} onClick={onDismiss}><X size={19} aria-hidden="true"/></button>}
 </aside>;
}

export function Announcement({item}:{item?:PublicNotice|null}){
 const [closed,setClosed]=useState(dismissed);
 const wrap=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  const sync=(event:StorageEvent)=>{if(event.key===dismissKey||event.key===null)setClosed(dismissed());};
  window.addEventListener('storage',sync);return()=>window.removeEventListener('storage',sync);
 },[]);
 if(!item)return null;
 const key=item.id+':'+item.revision;
 if(closed.has(key))return null;
 return <div ref={wrap} className="rr-notice-announcement-wrap">
  <NoticeCard content={item} onDismiss={()=>{
   const next=new Set([...closed,key].slice(-dismissLimit));
   const target=wrap.current?.parentElement?.querySelector('h1');
   setClosed(next);
   try{localStorage.setItem(dismissKey,JSON.stringify([...next]));}catch{/* In private mode the in-page dismissal still works. */}
   if(target){if(!target.hasAttribute('tabindex'))target.setAttribute('tabindex','-1');target.focus({preventScroll:true});}
  }}/>
 </div>;
}

export function Advertisement({item}:{item?:PublicNotice|null}){
 if(!item)return null;
 const image=item.has_image?'/api'+endpoint+'/'+encodeURIComponent(item.id)+'/image?rev='+item.revision:undefined;
 return <div className="rr-notice-ad-wrap"><NoticeCard content={item} imageSrc={image}/></div>;
}
