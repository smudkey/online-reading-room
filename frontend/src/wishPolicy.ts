import {normalizeIsbn} from './catalogFacets.ts';

export type WishInput={title:string;author:string;isbn:string;note:string};
export type Wish=WishInput & {id:string;created:string;fulfilled_at:string|null;book_id:string|null;book_title?:string|null;book_visible?:boolean};
export type WishBook={id:string;title:string;author?:string;isbn?:string};
export type WishAction={action:'add';data:WishInput}|{action:'edit';id:string;data:WishInput}|{action:'delete';id:string};

function normal(value:string|undefined,title=false){
 const result=(value??'').normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
 return title&&result.startsWith('《')&&result.endsWith('》')?result.slice(1,-1).trim():result;
}

export function editionKey(value:string|undefined){
 const code=normalizeIsbn(value??'');
 if(!code||code.length===13)return code??'';
 const head='978'+code.slice(0,9);
 return head+(10-[...head].reduce((n,c,i)=>n+(i%2===0?1:3)*Number(c),0)%10)%10;
}

export function validateWish(fields:WishInput):WishInput{
 const clean={title:fields.title.trim(),author:fields.author.trim(),isbn:fields.isbn.trim(),note:fields.note.trim()};
 if(!normal(clean.title,true))throw new Error('请填写想读的书名。');
 const isbn=normalizeIsbn(clean.isbn);
 if(isbn===null)throw new Error('ISBN 校验失败，请检查号码和版次。');
 return {...clean,isbn};
}

export function findWishBooks(wish:WishInput,books:readonly WishBook[]){
 const isbn=editionKey(wish.isbn),title=normal(wish.title,true),author=normal(wish.author);
 return books.filter(book=>isbn?editionKey(book.isbn)===isbn:
  normal(book.title,true)===title&&(!author||normal(book.author)===author));
}

export function matchingWish(a:WishInput,b:WishInput){
 const edition=editionKey(a.isbn);
 return edition?editionKey(b.isbn)===edition:!editionKey(b.isbn)&&normal(a.title,true)===normal(b.title,true)&&normal(a.author)===normal(b.author);
}

export function fulfillLocalWishes(wishes:Wish[],books:readonly WishBook[],at:string){
 let changed=false;
 const next=wishes.map(wish=>{
  if(wish.fulfilled_at)return wish;
  const [book,...other]=findWishBooks(wish,books);
  if(!book||other.length)return wish;
  changed=true;
  return {...wish,fulfilled_at:at,book_id:book.id,book_title:book.title};
 });
 return changed?next:wishes;
}
