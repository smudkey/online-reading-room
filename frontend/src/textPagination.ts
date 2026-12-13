// First character at or beyond a page; length means the paragraph ended earlier.
export function firstOffsetOnPage(length:number,page:number,measure:(offset:number)=>number){
 let start=0,end=Math.max(0,length);
 while(start<end){const mid=Math.floor((start+end)/2);if(measure(mid)<page)start=mid+1;else end=mid;}
 return start;
}
export function annotationStart(text:string,quote:string,offset?:number){
 if(!quote)return -1;
 if(offset!==undefined)return Number.isInteger(offset)&&offset>=0&&text.slice(offset,offset+quote.length)===quote?offset:-1;
 return text.indexOf(quote);
}
type PassageBlock={section:number;paragraph:number;text:string};
type PassageNote={kind:string;quote:string;note?:string;important?:boolean;anchor:{section?:number;offset?:number;textOffset?:number;endSection?:number;endOffset?:number;endTextOffset?:number;cfi?:string;rects?:number[][];mode?:string}};
export type PassageMark={start:number;end:number;important:boolean;remark:string};

export function indexPassageMarks(blocks:readonly PassageBlock[],notes:readonly PassageNote[]){
 const result=new Map<string,PassageMark[]>();
 if(!notes.length)return result;
 const key=(block:PassageBlock)=>`${block.section}:${block.paragraph}`;
 const positions=new Map(blocks.map((block,i)=>[key(block),i]));
 const offset=(value:number|undefined,size:number)=>Number.isInteger(value)&&value!>=0&&value!<=size;
 for(const note of notes){
  const {anchor,quote}=note;
  if(!quote||(note.kind!=='highlight'&&note.kind!=='annotation')||anchor.cfi||anchor.rects||anchor.mode&&anchor.mode!=='text')continue;
  const from=positions.get(`${anchor.section}:${anchor.offset}`);
  if(from===undefined)continue;
  const to=positions.get(`${anchor.endSection}:${anchor.endOffset}`);
  const start=anchor.textOffset,end=anchor.endTextOffset;
  const add=(at:number,left:number,right:number)=>{
   if(right<=left)return;
   const k=key(blocks[at]),spans=result.get(k)??[];
   spans.push({start:left,end:right,important:!!note.important,remark:note.note||''});
   result.set(k,spans);
  };
  if(to!==undefined&&to>from&&offset(start,blocks[from].text.length)&&offset(end,blocks[to].text.length)
   &&to-from<=10000){
   let size=blocks[from].text.length-start!+end!;
   for(let at=from+1;at<to&&size<=20000;at++)size+=blocks[at].text.length+1;
   if(size>20000)continue;
   for(let at=from;at<=to;at++)add(at,at===from?start!:0,at===to?end!:blocks[at].text.length);
  }else{
   const found=annotationStart(blocks[from].text,quote,start);
   if(found>=0)add(from,found,found+quote.length);
  }
 }
 for(const [k,spans] of result){
  const merged:PassageMark[]=[];
  spans.sort((a,b)=>a.start-b.start||a.end-b.end);
  for(const span of spans){
   const last=merged.at(-1);
   if(last&&span.start<last.end){
    last.end=Math.max(last.end,span.end);
    if(span.important&&span.remark||!last.remark)last.remark=span.remark;
    last.important||=span.important;
   }else merged.push(span);
  }
  result.set(k,merged);
 }
 return result;
}
export function findPageBlock<T extends {first:number;last:number}>(blocks:T[],page:number):T|undefined{
 const index=firstOffsetOnPage(blocks.length,page,i=>blocks[i].last);
 const block=blocks[index];return block&&block.first<=page?block:undefined;
}
