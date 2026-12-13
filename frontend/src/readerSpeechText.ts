export type SpeechRun={start:number;end:number};
export type SpeechParagraph={start:number;label:string};
export type SpeechSurface={text:string;runs:(SpeechRun&{node:Text})[];paragraphs:SpeechParagraph[];article:HTMLElement};

export function overlappingSpeechRuns<T extends SpeechRun>(runs:readonly T[],start:number,end:number){
 if(end<=start)return [];
 return runs.flatMap(run=>{
  const left=Math.max(run.start,start),right=Math.min(run.end,end);
  return right>left?[{run,offset:left-run.start,length:right-left}]:[];
 });
}

export function speechSnippet(text:string){
 const normalized=text.replace(/\s+/gu,' ').trim();
 const points=Array.from(normalized);
 return points.length>52?points.slice(0,51).join('')+'…':normalized;
}

export function captureSpeechSurface(article:HTMLElement):SpeechSurface{
 const doc=article.ownerDocument,blocks=Array.from(article.children) as HTMLElement[];
 const runs:SpeechSurface['runs']=[],paragraphs:SpeechParagraph[]=[];
 let text='';
 const hidden=(node:Element)=>node.matches('[hidden],[aria-hidden="true"],.missing-text,.text-source-syntax')||(node as HTMLElement).style?.display==='none';
 for(const block of blocks){
  if(hidden(block))continue;
  const walker=doc.createTreeWalker(block,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,{acceptNode:node=>{
   if(node.nodeType===Node.ELEMENT_NODE){
    const element=node as Element;
    if(hidden(element))return NodeFilter.FILTER_REJECT;
    return element.localName==='br'?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_SKIP;
   }
   return NodeFilter.FILTER_ACCEPT;
  }});
  const fragments:(Text|string)[]=[];
  for(let node=walker.nextNode();node;node=walker.nextNode())fragments.push(node.nodeType===Node.TEXT_NODE?node as Text:'\n');
  const label=speechSnippet(fragments.map(fragment=>typeof fragment==='string'?fragment:fragment.data).join(''));
  if(!label)continue;
  if(text)text+='\n';
  paragraphs.push({start:text.length,label});
  for(const fragment of fragments){
   if(typeof fragment==='string'){text+=fragment;continue;}
   const start=text.length;text+=fragment.data;
   if(text.length>start)runs.push({node:fragment,start,end:text.length});
  }
 }
 return {text,runs,paragraphs,article};
}

export function speechRectangles(surface:SpeechSurface,focus:{start:number;end:number},clip:DOMRect){
 const rectangles:{left:number;top:number;width:number;height:number}[]=[];
 const doc=surface.article.ownerDocument;
 for(const {run,offset,length} of overlappingSpeechRuns(surface.runs,focus.start,focus.end)){
  if(!run.node.isConnected||offset+length>run.node.length)continue;
  const range=doc.createRange();range.setStart(run.node,offset);range.setEnd(run.node,offset+length);
  for(const rect of Array.from(range.getClientRects())){
   const left=Math.max(clip.left,rect.left),top=Math.max(clip.top,rect.top),right=Math.min(clip.right,rect.right),bottom=Math.min(clip.bottom,rect.bottom);
   if(right-left>.5&&bottom-top>.5)rectangles.push({left:left-clip.left,top:top-clip.top,width:right-left,height:bottom-top});
  }
 }
 return rectangles;
}
