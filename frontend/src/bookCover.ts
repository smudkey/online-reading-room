import type {Book} from './api';

const pendingCoverDelays=[2000,5000,12000,25000];

export function coverImageRequest(book:Pick<Book,'id'|'cover'|'removed'>,src:string|null|undefined,attempt:number,publicCover=false):{url:string;retryAfterMs?:number}|null{
 if(src!==undefined)return src?{url:src}:null;
 const cover=book.cover;
 if(book.removed||!cover||cover.state==='missing')return null;
 const endpoint=(publicCover?'/api/public/books/':'/api/books/')+encodeURIComponent(book.id)+'/cover',params=new URLSearchParams();
 if(cover.revision)params.set('rev',cover.revision);
 if(cover.state==='pending'){
  if(attempt>pendingCoverDelays.length)return null;
  params.set('attempt',String(attempt));
  return {url:endpoint+'?'+params,retryAfterMs:pendingCoverDelays[attempt]};
 }
 return {url:endpoint+(params.size?'?'+params:'')};
}
