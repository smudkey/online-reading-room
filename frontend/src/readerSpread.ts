import type {TextPage} from './textWindow';

export function wideReadingWidth(width:number,fontSize=20,margin=36){
 return width>=Math.max(1080,2*(22*fontSize+2*margin));
}
export function pageColumns(pages:readonly TextPage[],columns:1|2,eof:boolean):TextPage[]{
 if(columns===1)return [...pages];
 const spreads:TextPage[]=[];
 for(let i=0;i<pages.length;i+=2){
  if(i+1===pages.length&&!eof)break;
  spreads.push({start:pages[i].start,end:(pages[i+1]??pages[i]).end});
 }
 return spreads;
}
