import type {Book} from './api';

export type DeskTab='shelves'|'recent'|'reading'|'favorites'|'finished'|'later';
export const deskTabs=[['shelves','书单'],['recent','最近阅读'],['later','稍后读'],['reading','在读'],['favorites','收藏'],['finished','已读']] as const;
export const deskHref=(tab:DeskTab)=>'#/shelves'+(tab==='shelves'?'':'?tab='+tab);
export function deskTab(hash:string):DeskTab{
 const tab=new URLSearchParams(hash.split('?')[1]||'').get('tab');
 return deskTabs.find(([key])=>key===tab)?.[0]||'shelves';
}
const themeNotes:Record<string,string>={'文学':'散文、故事和写作练习','历史':'从日常物件追问时间留下的线索','自然':'用具体观察认识身边的世界','科技':'从常用工具理解技术原理','艺术':'练习观看、构图与表达','生活':'可在日常尝试的观察和整理方法'};
export function browseThemes(books:Book[]){
 const tags=new Map<string,Book[]>();
 for(const book of books){
  for(const name of new Set(book.tags.map(tag=>tag.trim()).filter(Boolean))){
   const group=tags.get(name);
   if(group)group.push(book);else tags.set(name,[book]);
  }
 }
 return [...tags].map(([name,items])=>({name,books:items,note:Object.hasOwn(themeNotes,name)?themeNotes[name]:''}))
  .sort((a,b)=>b.books.length-a.books.length||a.name.localeCompare(b.name,'zh-CN'));
}
export function deskEntries(books:Book[],tab:Exclude<DeskTab,'shelves'>){
 if(tab==='favorites')return books.filter(book=>book.favorite);
 if(tab==='finished')return books.filter(book=>book.status==='finished');
 if(tab==='later')return books.filter(book=>book.read_later_at).sort((a,b)=>(b.read_later_at||'').localeCompare(a.read_later_at||''));
 return books.filter(book=>tab==='reading'?book.status==='reading':Boolean(book.progress&&book.versions.some(v=>v.available&&v.id===book.progress?.version_id)))
  .sort((a,b)=>(b.progress?.updated||'').localeCompare(a.progress?.updated||''));
}
export function savedProgress(book:Book):{percent:number|null;label:string}{
 if(book.status==='finished')return {percent:100,label:'已看完'};
 if(!book.progress)return {percent:null,label:'尚未阅读'};
 if(book.access?.mode==='vip'&&!book.access.can_read_full)return {percent:null,label:'试读位置已保存'};
 const fraction=book.progress.position?.fraction;
 if(typeof fraction!=='number'||!Number.isFinite(fraction))return {percent:null,label:'阅读位置已保存'};
 const percent=Math.max(0,Math.min(99,Math.floor(fraction*100)));
 return {percent,label:percent>0?'已读 '+percent+'%':'刚开始阅读'};
}
export function readerReturn(path?:string|null){
 if(path&&/^\/collections\/[a-f0-9]{32}$/.test(path))return path;
 if(!path||path.length>2400||!/^(?:\/library(?:\/[a-zA-Z0-9_-]+)?|\/shelves|\/catalogue|\/book\/[a-zA-Z0-9_-]+)(?:\?[^#\s]*)?$/.test(path.replaceAll(' ','%20')))return undefined;
 const index=path.indexOf('?');
 if(index<0)return path;
 const base=path.slice(0,index),params=new URLSearchParams(path.slice(index+1));
 if(base==='/shelves')return deskHref(deskTab(path)).slice(1);
 const keys=base==='/catalogue'?['q','category','author','series','format','access','status','sort','page','view']:base.startsWith('/book/')?['from','shelf']:[];
 const clean=new URLSearchParams();
 for(const key of keys){const value=params.get(key);if(value)clean.set(key,value);}
 return base+(clean.size?'?'+clean.toString():'');
}
