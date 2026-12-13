export type TextMatch={section:number;paragraph:number;offset:number;length:number;pre:string;match:string;post:string};
export type EpubMatch={cfi:string;label:string;pre:string;match:string;post:string};
type SearchBlock={section:number;paragraph:number;text:string;hidden?:boolean;missing?:boolean;hiddenPrefix?:number};

export function findReaderMatches(blocks:readonly SearchBlock[],query:string,limit=300):TextMatch[]{
 const needle=query.trim().slice(0,160);
 if(!needle||limit<1)return [];
 const expression=new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'giu');
 const hits:TextMatch[]=[];
 for(const block of blocks){
  if(block.hidden||block.missing||block.paragraph<0)continue;
  const start=block.hiddenPrefix??0;
  expression.lastIndex=start;
  for(let hit=expression.exec(block.text);hit;hit=expression.exec(block.text)){
   hits.push({section:block.section,paragraph:block.paragraph,offset:hit.index,length:hit[0].length,
    pre:block.text.slice(Math.max(start,hit.index-28),hit.index),match:hit[0],post:block.text.slice(hit.index+hit[0].length,hit.index+hit[0].length+44)});
   if(hits.length>=limit)return hits;
  }
 }
 return hits;
}
