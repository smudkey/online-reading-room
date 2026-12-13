import type {Book} from './api';

export function moveBookToPosition(ids:readonly string[],id:string,position:number):readonly string[]{
 const index=ids.indexOf(id),target=position-1;
 if(index<0||!Number.isInteger(target)||target<0||target>=ids.length||target===index)return ids;
 const next=[...ids];next.splice(index,1);next.splice(target,0,id);return next;
}

export function composeBookOrder(original:readonly string[],orderedVisible:readonly string[]){
 const visible=new Set(orderedVisible);let index=0;
 return original.map(id=>visible.has(id)?orderedVisible[index++]:id);
}

export function bookOrderRanks(ids:readonly string[],visibleIds:Iterable<string>){
 const visible=new Set(visibleIds),ranks=new Map<string,number>();
 for(const id of ids)if(visible.has(id)&&!ranks.has(id))ranks.set(id,ranks.size+1);
 return ranks;
}

export function nextReadingBook(ids:readonly string[],current:string,books:readonly Book[]){
 const from=ids.indexOf(current);if(from<0)return;
 const byId=new Map(books.filter(book=>!book.removed).map(book=>[book.id,book]));
 const ranks=bookOrderRanks(ids,byId.keys());
 for(let i=from+1;i<ids.length;i++){
  const book=byId.get(ids[i]);
  if(book&&book.status!=='finished'&&book.versions.length)return{book,position:ranks.get(book.id)!};
 }
}
