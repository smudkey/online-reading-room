import type {Book} from './api';

export function recentReading(books:readonly Book[]){
 return books.flatMap(book=>{
  const updated=book.progress?Date.parse(book.progress.updated):NaN;
  return !book.removed&&Number.isFinite(updated)?[{book,updated}]:[];
 }).sort((a,b)=>b.updated-a.updated||a.book.id.localeCompare(b.book.id)).slice(0,3).map(({book})=>book);
}

export function inProgressReading(books:readonly Book[]){
 const time=(book:Book)=>Date.parse(book.progress?.updated??'')||0;
 return books.filter(book=>!book.removed&&book.status==='reading')
  .sort((a,b)=>time(b)-time(a)||a.title.localeCompare(b.title,'zh'));
}

export function pdfEndVisible(index:number,pages:number,rendered:boolean,bottomInViewport:number,viewportHeight:number){
 return rendered&&pages>0&&index===pages-1&&viewportHeight>0&&bottomInViewport>0&&bottomInViewport<=viewportHeight+3;
}
