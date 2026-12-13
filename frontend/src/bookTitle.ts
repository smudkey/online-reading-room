const graphemes=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):null;

export function shelfBookTitle(title:string){
 let short='',count=0;
 const segments=graphemes?.segment(title);
 if(!segments){
  const chars=Array.from(title);
  return chars.length>8?chars.slice(0,8).join('')+'…':title;
 }
 for(const {segment} of segments){
  if(count++===8)return short+'…';
  short+=segment;
 }
 return short;
}
