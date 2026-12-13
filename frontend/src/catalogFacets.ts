export const facetLabels={author:'作者',publisher:'出版社',tag:'标签'} as const;
export type FacetKind=keyof typeof facetLabels;
export type Facet={kind:FacetKind;value:string};
export type CatalogBook={title:string;author?:string;publisher?:string;tags?:string[];isbn?:string;series?:string};
const normal=(value:string)=>value.normalize('NFKC').trim().toLocaleLowerCase();
const locale=new Intl.Collator('zh-CN',{numeric:true});

const authorBrackets=new Map(Object.entries({'(':')','（':'）','[':']','［':'］','{':'}','｛':'｝','【':'】','〔':'〕','〖':'〗','﹝':'﹞','〈':'〉'}));
const authorSeparator=/[,，、&＆;；\t\r\n]/u;
const eastAsianName=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const creditToken=/^(?:等[著译譯]|著)[。.!！]*$/u;
const creditSuffix=/(?:\s*等\s*[著译譯]|\s*著)[。.!！]*$/u;

function withoutAuthorNotes(raw:string){
 // Only drop balanced groups, including any nested brackets and separators.
 const parts:string[]=[],brackets:string[]=[];
 let from=0,start=0;
 for(let i=0;i<raw.length;i++){
  const char=raw[i],closing=authorBrackets.get(char);
  if(closing){
   if(!brackets.length)start=i;
   brackets.push(closing);
  }else if(brackets.length&&char===brackets.at(-1)){
   brackets.pop();
   if(!brackets.length){parts.push(raw.slice(from,start));from=i+1;}
  }
 }
 parts.push(raw.slice(from));
 return parts.join('');
}

function authorNames(raw:string){
 const names:string[]=[];
 const add=(rawName:string)=>{
  const name=rawName.trim().replace(creditSuffix,'').trim();
  if(name)names.push(name);
 };
 const text=withoutAuthorNotes(raw).replace(/&amp;/giu,'&');
 for(const field of text.split(authorSeparator)){
  const words=field.trim().replace(/\s*([·・‧])\s*/gu,'$1').replace(/等\s+([著译譯])(?=[。.!！\s]|$)/gu,'等$1').split(/(\s+)/u);
  let name=words[0];
  for(let i=1;i<words.length;i+=2){
   const gap=words[i],next=words[i+1],previous=words[i-1];
   // A single space inside a Western name is ambiguous. Split at a wider gap
   // between complete-looking names, or when a credit gives a clear boundary.
   const wideGap=gap.length>1||gap.includes('\u3000');
   const nextGap=words[i+2];
   const westernBoundary=wideGap&&name.includes(' ')&&!/^\p{L}\.$/u.test(previous)&&nextGap?.length===1
    &&!nextGap.includes('\u3000')&&!!words[i+3]&&!creditToken.test(words[i+3]);
   if(!creditToken.test(next)&&(creditSuffix.test(name)||eastAsianName.test(previous)||eastAsianName.test(next)||westernBoundary)){
    add(name);name=next;
   }else name+=' '+next;
  }
  add(name);
 }
 return names;
}

export function normalizeIsbn(value:string):string|null{
 const code=value.normalize('NFKC').replace(/[\s\-‐–—]/gu,'').toUpperCase();
 if(!code)return '';
 if(/^[0-9]{9}[0-9X]$/u.test(code))return [...code].reduce((n,c,i)=>n+(10-i)*(c==='X'?10:Number(c)),0)%11===0?code:null;
 if(/^97[89][0-9]{10}$/u.test(code))return [...code].reduce((n,c,i)=>n+(i%2===0?1:3)*Number(c),0)%10===0?code:null;
 return null;
}

export function facetValues(book:CatalogBook,kind:FacetKind){
 const raw=kind==='tag'?book.tags:kind==='author'?authorNames(book.author??''):(book.publisher??'').split(/[、;；]/u);
 const unique=new Map<string,string>();
 for(const value of Array.isArray(raw)?raw:[]){
  if(typeof value==='string'&&value.trim()&&!unique.has(normal(value)))unique.set(normal(value),value.trim());
 }
 return [...unique.values()];
}

export function matchesCatalog(book:CatalogBook,search:string,facet:Facet|null){
 if(facet){
  const values=facetValues(book,facet.kind).map(normal);
  if(!values.includes(normal(facet.value))){
   // Older deep links may point to a literal credit or a pair of authors.
   if(facet.kind!=='author')return false;
   const authors=authorNames(facet.value);
   if(!authors.length||!authors.every(author=>values.includes(normal(author))))return false;
  }
 }
 const term=normal(search);
 if(!term)return true;
 const isbn=normalizeIsbn(term);
 if(isbn&&book.isbn===isbn)return true;
 return [book.title,book.author,book.publisher,book.series,book.isbn,...(Array.isArray(book.tags)?book.tags:[])]
  .some(value=>typeof value==='string'&&normal(value).includes(term));
}

export const matchesFacetOption=(value:string,search:string)=>normal(value).includes(normal(search));

export function catalogOptions(books:readonly CatalogBook[],kind:FacetKind){
 const counts=new Map<string,{value:string;count:number}>();
 for(const book of books)for(const value of facetValues(book,kind)){
  const key=normal(value),previous=counts.get(key);
  if(previous)previous.count++;
  else counts.set(key,{value,count:1});
 }
 return [...counts.values()].sort((a,b)=>locale.compare(a.value,b.value));
}
export function facetFromParams(params:URLSearchParams):Facet|null{
 const kind=params.get('facet'),value=params.get('value')?.trim();
 if(!kind||!Object.hasOwn(facetLabels,kind)||!value||value.length>512)return null;
 const display=kind==='author'?facetValues({title:'',author:value},'author').join('、'):value;
 return display?{kind:kind as FacetKind,value:display}:null;
}
export function facetQuery(facet:Facet|null){
 return facet?'?'+new URLSearchParams({facet:facet.kind,value:facet.value}).toString():'';
}
