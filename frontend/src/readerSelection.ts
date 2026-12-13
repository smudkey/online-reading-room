import type {Note} from './api';

export type PassageSelection={quote:string;anchor:Note['anchor']};

export function passageKey({quote,anchor}:PassageSelection){
 const {section,offset,textOffset,endSection,endOffset,endTextOffset,cfi,rects}=anchor;
 if(cfi)return JSON.stringify([quote,cfi]);
 if(rects)return JSON.stringify([quote,section,rects.map(rect=>rect.map(n=>Math.round(n*500)/500))]);
 return JSON.stringify([quote,section,offset,textOffset,endSection,endOffset,endTextOffset]);
}
export async function copyPassage(quote:string){
 if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(quote);return;}
 const input=document.createElement('textarea'),focused=document.activeElement as HTMLElement|null;
 input.value=quote;input.readOnly=true;input.style.position='fixed';input.style.opacity='0';input.setAttribute('aria-hidden','true');
 document.body.append(input);input.select();
 try{if(!document.execCommand('copy'))throw new Error('浏览器暂不允许复制。');}
 finally{input.remove();focused?.focus({preventScroll:true});}
}

// Native selection handles often report selectionchange after touchend. Commit
// the settled range once instead of writing every intermediate drag position.
export function observePassageSelection(doc:Document,scope:()=>HTMLElement|null,onSettled:()=>void){
 let timer:ReturnType<typeof setTimeout>|undefined,held=false,touch=false;
 const schedule=()=>{
  clearTimeout(timer);
  if(held||!doc.getSelection()||doc.getSelection()?.isCollapsed)return;
  const coarse=touch||doc.defaultView?.matchMedia('(pointer:coarse)').matches;
  timer=setTimeout(onSettled,coarse?800:170);
 };
 const down=(event:PointerEvent)=>{
  if(!scope()?.contains(event.target as Node)||!event.isPrimary)return;
  touch=event.pointerType==='touch';held=true;clearTimeout(timer);
 };
 const up=(event:PointerEvent)=>{if(!event.isPrimary)return;held=false;schedule();};
 const blur=()=>{held=false;clearTimeout(timer);};
 doc.addEventListener('selectionchange',schedule);
 doc.addEventListener('pointerdown',down,true);
 doc.addEventListener('pointerup',up,true);
 doc.addEventListener('pointercancel',up,true);
 doc.defaultView?.addEventListener('blur',blur);
 return()=>{
  clearTimeout(timer);
  doc.removeEventListener('selectionchange',schedule);doc.removeEventListener('pointerdown',down,true);
  doc.removeEventListener('pointerup',up,true);doc.removeEventListener('pointercancel',up,true);
  doc.defaultView?.removeEventListener('blur',blur);
 };
}

export function capturePassage(view:HTMLElement,section:number,text:boolean):PassageSelection|undefined{
 const s=view.ownerDocument.getSelection();
 if(!s||s.isCollapsed||!s.rangeCount||!view.contains(s.anchorNode))return;
 const raw=s.toString(),quote=raw.trim();
 if(!quote||quote.length>10000)return;
 const range=s.getRangeAt(0);
 if(!view.contains(range.startContainer)||!view.contains(range.endContainer))return;
 const fragment=(node:Node)=>(node.nodeType===Node.ELEMENT_NODE?node as Element:node.parentElement)?.closest<HTMLElement>('[data-reading-block]');
 if(text){
  const start=fragment(range.startContainer),end=fragment(range.endContainer);
  if(!start||!end||start.closest('.text-page-measure')||start.closest('.missing-text')||end.closest('.missing-text'))return;
  const offset=(element:HTMLElement,node:Node,index:number)=>{
   const prefix=range.cloneRange();prefix.selectNodeContents(element);prefix.setEnd(node,index);
   return Number(element.dataset.sourceStart||0)+prefix.toString().length;
  };
  const first=offset(start,range.startContainer,range.startOffset)+raw.length-raw.trimStart().length;
  const last=offset(end,range.endContainer,range.endOffset)-(raw.length-raw.trimEnd().length);
  const anchor:Note['anchor']={section:Number(start.dataset.section),offset:Number(start.dataset.paragraph),textOffset:first,mode:'text'};
  if(start!==end){anchor.endSection=Number(end.dataset.section);anchor.endOffset=Number(end.dataset.paragraph);anchor.endTextOffset=Math.max(0,last);}
  return {quote,anchor};
 }
 const startElement=range.startContainer.nodeType===Node.ELEMENT_NODE?range.startContainer as Element:range.startContainer.parentElement;
 const pdf=startElement?.closest<HTMLElement>('[data-pdf-page]');
 if(!pdf||!view.contains(pdf)||!pdf.contains(range.endContainer))return;
 const box=pdf.getBoundingClientRect();
 if(!box.width||!box.height)return;
 const clamp=(n:number)=>Math.round(Math.max(0,Math.min(1,n))*100000)/100000;
 const rects=Array.from(range.getClientRects()).slice(0,180).map(r=>[clamp((r.left-box.left)/box.width),clamp((r.top-box.top)/box.height),clamp(r.width/box.width),clamp(r.height/box.height)]).filter(r=>r[2]&&r[3]);
 const page=Number(pdf.dataset.pdfPage);
 if(rects.length)return{quote,anchor:{section:Number.isInteger(page)&&page>0?page-1:section,rects,mode:'original'}};
}
