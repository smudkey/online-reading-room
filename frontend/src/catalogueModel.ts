import type {Book} from './api';
import {isCollectionDetailHref} from './readingCollections.ts';
import {isHomeShelfHref} from './homeShelfModel.ts';

export type CatalogueFilters={q:string;category:string;author:string;series:string;format:string;access:'all'|'free'|'vip';status:string;sort:'recent'|'title'|'relevance';page:number;view:'grid'|'list'};
const defaults:CatalogueFilters={q:'',category:'',author:'',series:'',format:'',access:'all',status:'',sort:'recent',page:1,view:'grid'};
const norm=(value:string)=>value.normalize('NFKC').trim().toLocaleLowerCase();
export const authorKey=(value:string)=>norm(value).replace(/\s+/g,' ');
const authorOrder=new Intl.Collator('zh-Hans-CN-u-co-pinyin',{sensitivity:'base',numeric:true});
const isbn=(value:string)=>norm(value).replace(/[\s\p{Pd}]/gu,'');

export function authorCredits(value:string){
 const names=new Map<string,string>();
 // The importer joins separate creators with 、. Commas may be part of a name.
 for(const credit of value.split(/[、;；\r\n]+/u)){
  const name=credit.trim().replace(/\s+/g,' '),key=authorKey(name);
  if(key&&!names.has(key))names.set(key,name);
 }
 return [...names.values()];
}
function authorKeys(value:string){
 const keys=new Set(authorCredits(value).map(authorKey));
 if(keys.size>1)keys.add(authorKey(value)); // Preserve links created before individual author filtering.
 return keys;
}
export type CatalogueAuthor={name:string;books:Book[]};
export function catalogueAuthors(books:Book[]){
 const names=new Map<string,CatalogueAuthor>();
 for(const book of books)for(const name of authorCredits(book.author)){
  const key=authorKey(name),group=names.get(key);
  if(group)group.books.push(book);
  else names.set(key,{name,books:[book]});
 }
 return [...names.values()].sort((a,b)=>authorOrder.compare(a.name,b.name));
}
export function catalogueFilters(hash:string):CatalogueFilters{
 const params=new URLSearchParams(hash.split('?')[1]||'');
 const rawPage=params.get('page')||'1';
 const number=/^\d+$/.test(rawPage)?Number(rawPage):1;
 const access=params.get('access');
 const status=params.get('status')||'';
 const sort=params.get('sort');
 return {q:(params.get('q')||'').trim().slice(0,200),category:(params.get('category')||'').trim(),author:(params.get('author')||'').trim(),series:(params.get('series')||'').trim().slice(0,240),format:(params.get('format')||'').trim().toUpperCase(),access:access==='free'||access==='vip'?access:'all',status:['to_read','reading','finished','favorite','read_later'].includes(status)?status:'',sort:sort==='title'||sort==='relevance'?sort:'recent',page:Number.isSafeInteger(number)&&number>0?number:1,view:params.get('view')==='list'?'list':'grid'};
}
export function catalogueHref(filters:Partial<CatalogueFilters>,route='/catalogue'){
 const values={...defaults,...filters};
 const params=new URLSearchParams();
 for(const key of ['q','category','author','series','format','access','status','sort','page','view'] as const){
  if(values[key]!==defaults[key]&&values[key]!=='')params.set(key,String(values[key]));
 }
 return '#'+route+(params.size?'?'+params.toString():'');
}
export function catalogueTags(books:Book[]){
 const counts=new Map<string,number>();
 for(const book of books)for(const tag of new Set((book.tags||[]).map(t=>t.trim()).filter(Boolean)))counts.set(tag,(counts.get(tag)||0)+1);
 return [...counts].map(([value,count])=>({value,count})).sort((a,b)=>b.count-a.count||a.value.localeCompare(b.value,'zh-CN'));
}
export const catalogueFormats=(books:Book[])=>[...new Set(books.flatMap(book=>book.versions.map(v=>v.format.trim().toUpperCase()).filter(Boolean)))].sort();
export function catalogueSeries(books:Book[]){
 const names=new Map<string,{name:string;books:Book[]}>();
 for(const book of books){
  const name=book.series?.trim()||'',key=norm(name);
  if(!key)continue;
  const group=names.get(key);
  if(group)group.books.push(book);
  else names.set(key,{name,books:[book]});
 }
 return [...names.values()].sort((a,b)=>b.books.length-a.books.length||a.name.localeCompare(b.name,'zh-CN'));
}
export function formatLabel(format:string){return format.toUpperCase()==='MD'?'Markdown':format.toUpperCase();}
function matchingScore(book:Book,q:string,terms:string[]){
 const title=norm(book.title), compact=isbn(q), code=book.isbn?isbn(book.isbn):'';
 if(q===title||compact&&compact===code)return 0;
 if(title.startsWith(q))return 1;
 if(title.includes(q)||terms.every(term=>title.includes(term)))return 2;
 const metadata=norm([book.title,book.author,book.publisher,book.series||'',...book.tags].join(' '));
 return terms.every(term=>metadata.includes(term)||code.includes(isbn(term)||'\0'))?3:-1;
}
const tagKeys=(book:Book)=>new Set(book.tags.map(norm).filter(Boolean));
const formatKeys=(book:Book)=>new Set(book.versions.map(v=>norm(v.format)).filter(Boolean));
const accessKey=(book:Book)=>book.access?.mode||'free';
const hasStatus=(book:Book,status:string)=>status==='favorite'?book.favorite:status==='read_later'?Boolean(book.read_later_at):book.status===status;

const dimensions=['access','category','format','author','series','status'] as const;
type Dimension=typeof dimensions[number];

export function catalogueFacets(books:Book[],input:Partial<CatalogueFilters>){
 const {q,access,category,format,author,series,status}={...defaults,...input};
 const query=norm(q),terms=query.split(/\s+/);
 const selected=[access==='all'?'':access,norm(category),norm(format),authorKey(author),norm(series),status];
 const counts=dimensions.map(()=>new Map<string,number>());
 for(const book of books){
  if(query&&matchingScore(book,query,terms)<0)continue;
  const states=new Set([book.status]);if(book.favorite)states.add('favorite');if(book.read_later_at)states.add('read_later');
  const values=[new Set([accessKey(book)]),tagKeys(book),formatKeys(book),authorKeys(book.author),new Set([norm(book.series||'')]),states];
  let mismatches=0;
  selected.forEach((value,i)=>{if(value&&!values[i].has(value))mismatches|=1<<i;});
  if(mismatches&&(mismatches&(mismatches-1)))continue;
  values.forEach((options,i)=>{
   if(mismatches&&mismatches!==(1<<i))return;
   const group=counts[i];
   for(const option of options)if(option)group.set(option,(group.get(option)||0)+1);
  });
 }
 return {count:(key:Dimension,value:string)=>counts[dimensions.indexOf(key)].get(key==='author'?authorKey(value):norm(value))||0};
}

export function catalogueResult(books:Book[],input:Partial<CatalogueFilters>,pageSize=24){
 const filters={...defaults,...input},q=norm(filters.q);
 const terms=q.split(/\s+/),scores=new Map<Book,number>();
 const category=norm(filters.category),author=authorKey(filters.author),series=norm(filters.series),format=norm(filters.format);
 const matches=books.filter(book=>{
  if(category&&!tagKeys(book).has(category))return false;
  if(author&&!authorKeys(book.author).has(author))return false;
  if(series&&norm(book.series||'')!==series)return false;
  if(format&&!formatKeys(book).has(format))return false;
  if(filters.access!=='all'&&accessKey(book)!==filters.access)return false;
  if(filters.status&&!hasStatus(book,filters.status))return false;
  if(q){const score=matchingScore(book,q,terms);if(score<0)return false;if(filters.sort==='relevance')scores.set(book,score);}
  return true;
 });
 if(filters.sort==='title')matches.sort((a,b)=>a.title.localeCompare(b.title,'zh-CN'));
 if(q&&filters.sort==='relevance')matches.sort((a,b)=>scores.get(a)!-scores.get(b)!);
 const size=Number.isSafeInteger(pageSize)&&pageSize>0?pageSize:24;
 const pages=Math.max(1,Math.ceil(matches.length/size));
 const page=Math.min(pages,Math.max(1,Number.isSafeInteger(filters.page)?filters.page:1));
 return {items:matches.slice((page-1)*size,page*size),total:matches.length,page,pages,pageSize:size};
}

export const isDeskListHref=(value:string)=>/^#\/shelves\?tab=(recent|reading|favorites|finished|later)$/.test(value);
export function bookHref(book:Pick<Book,'id'>,from?:string){
 return '#/book/'+encodeURIComponent(book.id)+(from&&(/^#\/catalogue(?:\?|$)/.test(from)||isDeskListHref(from)||isCollectionDetailHref(from)||isHomeShelfHref(from))?'?from='+encodeURIComponent(from):'');
}
export function catalogueBack(hash:string){
 const from=new URLSearchParams(hash.split('?')[1]||'').get('from');
 return from&&/^#\/catalogue(?:\?|$)/.test(from)?catalogueHref(catalogueFilters(from)):'#/catalogue';
}
export function readableVersion(book:Book,preferred?:string){
 const available=book.versions.filter(version=>version.available);
 return available.find(version=>version.id===preferred)||available.find(version=>version.id===book.progress?.version_id)||available[0];
}
export function searchSuggestions(books:Book[],query:string,limit=5){
 const q=norm(query);
 if(!q||limit<=0)return [];
 const titleMatch:Book[][]=[[],[],[],[]],terms=q.split(/\s+/);
 for(const book of books){
  const score=matchingScore(book,q,terms);
  if(score>=0&&titleMatch[score].length<limit)titleMatch[score].push(book);
 }
 return titleMatch.flat().slice(0,limit);
}

export function relatedBooks(book:Book,all:Book[],limit=4){
 const labels=new Map(book.tags.map(tag=>[norm(tag),tag.trim()] as const).filter(([key])=>key&&key!=='原创短读'));
 const tagged=all.filter(item=>item.id!==book.id).map(item=>({item,tags:tagKeys(item)}));
 const coverage=new Map<string,number>();
 for(const {tags} of tagged)for(const tag of tags)if(labels.has(tag))coverage.set(tag,(coverage.get(tag)||0)+1);
 const credits=authorCredits(book.author).map(name=>[authorKey(name),name] as const);
 return tagged.flatMap(({item,tags})=>{
  const shared=[...tags].filter(tag=>labels.has(tag)).sort((a,b)=>coverage.get(a)!-coverage.get(b)!);
  const names=authorKeys(item.author);
  const sameAuthor=credits.find(([key])=>names.has(key))?.[1];
  if(!sameAuthor&&!shared.length)return [];
  const score=(sameAuthor?1.2:0)+shared.reduce((sum,key)=>sum+2/(1+coverage.get(key)!),0);
  return [{book:item,score,reason:shared.length?'同主题：'+labels.get(shared[0]):'同作者：'+sameAuthor}];
 }).sort((a,b)=>b.score-a.score).slice(0,limit);
}
