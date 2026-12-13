import {useSitePreferences} from '../sitePreferences';
import {useState} from 'react';
import {Check,Clock3,X} from 'lucide-react';
import type {Book} from '../api';

export default function ReadLaterButton({book,iconOnly=false,onToggle,onRemoved}:{book:Book;iconOnly?:boolean;onToggle:(book:Book)=>Promise<boolean>;onRemoved?:()=>void}){
 const {t}=useSitePreferences();
 const [busy,setBusy]=useState(false),saved=Boolean(book.read_later_at);
 const label=saved?'从稍后读移除':'加入稍后读';
 const Icon=saved?(onRemoved?X:Check):Clock3;
 return <button type="button" className={iconOnly?'rr-icon-button rr-later-button':'rr-button rr-later-button'} aria-pressed={saved}
  aria-label={label+'《'+book.title+'》'} title={label} disabled={busy} onClick={async()=>{
   if(busy)return;
   setBusy(true);
   try{if(await onToggle(book)&&saved)onRemoved?.();}finally{setBusy(false);}
  }}><Icon size={17} aria-hidden="true"/>{!iconOnly&&(busy?t("正在保存…"):saved?(onRemoved?t("移除"):t("已加入稍后读")):t("稍后读"))}</button>;
}
