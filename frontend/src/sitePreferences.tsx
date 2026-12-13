import {createContext,useCallback,useContext,useLayoutEffect,useMemo,useState,type ReactNode} from 'react';
import {readSitePreferences,resolveMessage,sitePalette,sitePreferencesKey,type MessageValues,type SiteLocale,type SiteTheme} from './sitePreferencesModel';
import english from './siteStrings.en.json';

const systemQuery='(prefers-color-scheme: dark)';
type Translate=(source:string,values?:MessageValues)=>string;
const title='在线阅览室';
const palettes={pine:'#f7f7f1',paper:'#f7f0e2',night:'#141c1a'};

function stored(){
 try{return localStorage.getItem(sitePreferencesKey);}catch{return null;}
}
function languages(){return typeof navigator==='undefined'?[]:navigator.languages||[navigator.language];}
function prefersDark(){return typeof window!=='undefined'&&window.matchMedia(systemQuery).matches;}
function strings(locale:SiteLocale):Readonly<Record<string,string>>{return locale==='en'?english:{};}
const fallback={locale:'zh-CN' as SiteLocale,theme:'system' as SiteTheme,t:((source,values)=>resolveMessage(source,{},values)) as Translate,setLocale:(_value:SiteLocale)=>{},setTheme:(_value:SiteTheme)=>{}};
const Preferences=createContext(fallback);

export function SitePreferencesProvider({children}:{children:ReactNode}){
 const [settings,setSettings]=useState(()=>readSitePreferences(stored(),languages()));
 const [dark,setDark]=useState(prefersDark);
 const palette=sitePalette(settings.theme,dark);
 const t=useCallback<Translate>((source,values)=>resolveMessage(source,strings(settings.locale),values),[settings.locale]);
 useLayoutEffect(()=>{
  const media=window.matchMedia(systemQuery);
  const change=()=>setDark(media.matches);
  const sync=(event:StorageEvent)=>{if(event.key===sitePreferencesKey||event.key===null)setSettings(readSitePreferences(event.newValue,languages()));};
  media.addEventListener('change',change);
  window.addEventListener('storage',sync);
  return()=>{media.removeEventListener('change',change);window.removeEventListener('storage',sync);};
 },[]);
 useLayoutEffect(()=>{
  document.documentElement.lang=settings.locale;
  document.documentElement.dataset.portalTheme=palette;
  document.title=t(title);
  document.querySelector('link[rel=manifest]')?.setAttribute('href',settings.locale==='en'?'/manifest.en.webmanifest':'/manifest.webmanifest');
  document.querySelector('meta[name=theme-color]')?.setAttribute('content',palettes[palette]);
 },[palette,settings.locale,t]);
 const patch=useCallback((changes:Partial<typeof settings>)=>{
  setSettings(previous=>({...previous,...changes}));
  try{localStorage.setItem(sitePreferencesKey,JSON.stringify({...readSitePreferences(stored(),languages()),...changes}));}catch{/* private mode still supports changes during this visit */}
 },[]);
 const setTheme=useCallback((theme:SiteTheme)=>patch({theme}),[patch]);
 const setLocale=useCallback((locale:SiteLocale)=>patch({locale}),[patch]);
 const context=useMemo(()=>({...settings,t,setTheme,setLocale}),[settings,t,setTheme,setLocale]);
 return <Preferences.Provider value={context}>{children}</Preferences.Provider>;
}
export const useSitePreferences=()=>useContext(Preferences);
