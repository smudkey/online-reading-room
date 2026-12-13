import {requestJson,RequestError} from './request';
export type Version={id:string;book_id:string;format:string;pages:number;text_pages:number;filename:string;available:boolean;error:string;path:string};
export type Position={section?:number;fraction?:number;scroll?:number;mode?:string;updated?:string};
export type BookCover={state:'ready'|'pending'|'missing';revision?:string;source?:'epub'|'pdf'|'upload'|'page';page?:number};
export type BookAccess={mode:'free'|'vip';published:boolean;can_read_full:boolean;preview_pages:number;preview_chars:number;free_until?:string};
export type Book={access?:BookAccess;removed?:boolean;id:string;title:string;author:string;publisher:string;year:number|null;print_pages:number|null;tags:string[];favorite:boolean;status:string;read_later_at?:string|null;versions:Version[];progress:{version_id:string;position:Position;updated:string}|null;cover?:BookCover;isbn?:string;series?:string;description?:string};
export type Note={id:string;book_id:string;version_id:string;kind:string;quote:string;note:string;page:number;anchor:{section?:number;offset?:number;textOffset?:number;endSection?:number;endOffset?:number;endTextOffset?:number;rect?:number[];rects?:number[][];mode?:string;scroll?:number;cfi?:string};color:string;important:boolean;revision:number;updated:string};
export type Shelf={id:string;name:string;book_ids:string[]};
export type Job={id:string;type:string;status:string;progress:number;total:number;detail:string;version_id:string;start_page:number;end_page:number};
export type Stats={seconds:number;days:number;books:number;words:number;daily:Record<string,number>;hours:number[];per_book:Record<string,{seconds:number;days:number;words:number}>;titles:Record<string,string>;start:string;end:string;coverage:{book_id:string;text_pages:number;pages:number}[]};
export type Content={access?:{can_read_full:boolean;truncated:boolean;preview_pages:number;preview_chars:number;message?:string};version:Version;sections:{n:number;title:string;text:string;structure?:import('./textStructure').StructureHint[];pdfTextState?:string}[];outline?:{label:string;section:number;paragraph?:number;offset?:number;level:number;href?:string}[];summary_only?:boolean;section_count?:number;layout_pending?:boolean;reflowRevision?:number};
export type Preferences={fontSize?:number;lineHeight?:number;margin?:number;theme?:string;font?:string;idle?:number;tapToTurn?:boolean;swipeToTurn?:boolean;textWidth?:number;textWidthMode?:import('./readerZoom').TextWidthMode;readingColumns?:1|2;pdfFit?:import('./pdfLayout').PdfFitPreference;pdfCrop?:boolean;pdfSpread?:import('./pdfLayout').PdfSpread;pdfTextSpread?:import('./pdfLayout').PdfSpread;epubTypography?:import('./epubAppearance').EpubTypography;epubSpread?:import('./epubAppearance').EpubSpread;epubWidth?:import('./epubAppearance').EpubWidth};
export function notify(message:string){window.dispatchEvent(new CustomEvent('reader-toast',{detail:message}));}
export async function api<T=any>(path:string,method='GET',body?:unknown,options:{timeoutMs?:number;signal?:AbortSignal}={}):Promise<T>{
 const form=body instanceof FormData;
 try{return await requestJson<T>('/api'+path,{method,signal:options.signal,headers:{'X-Requested-With':'NASReader',...(!form&&body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:form?body:JSON.stringify(body)},form?{timeoutMs:600000,...options}:options);}
 catch(error){if(error instanceof RequestError&&error.status===401&&!path.startsWith('/auth/'))window.dispatchEvent(new Event('reader-auth'));throw error;}
}
export const run=(task:Promise<unknown>)=>task.catch(e=>notify(e.message));
export function saveFile(name:string,data:string,type='application/json'){const url=URL.createObjectURL(new Blob([data],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
export const duration=(seconds:number)=>seconds<60?Math.round(seconds)+' 秒':Math.floor(seconds/3600)>0?`${Math.floor(seconds/3600)} 小时 ${Math.floor(seconds%3600/60)} 分`:`${Math.floor(seconds/60)} 分钟`;
export const wordLabel=(n:number)=>n>=10000?(n/10000).toFixed(1)+' 万':n.toLocaleString();
export const go=(path:string)=>{location.hash=path;};
export function askConfirm(message:string):Promise<boolean>{return new Promise(resolve=>window.dispatchEvent(new CustomEvent('reader-confirm',{detail:{message,resolve}})));}
export const shelfContextQuery=(shelfId?:string)=>shelfId?'?shelf='+encodeURIComponent(shelfId):'';
export function readBook(b:Book,shelfId?:string,versionId?:string,restart=false,returnTo?:string){
 const version=versionId||b.progress?.version_id||b.versions[0]?.id;
 if(!version)return;
 const params=new URLSearchParams(shelfContextQuery(shelfId).slice(1));
 if(restart)params.set('restart','1');
 if(returnTo)params.set('return',returnTo);
 go('/read/'+encodeURIComponent(b.id)+'/'+encodeURIComponent(version)+(params.size?'?'+params:''));
}

