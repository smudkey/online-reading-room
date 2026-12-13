export const TEXT_SIZE_MIN=12;
export const TEXT_SIZE_MAX=48;
export const TEXT_SIZE_DEFAULT=20;
export const TEXT_WIDTH_DEFAULT=800;
export type TextWidthMode='auto'|'fixed'|'fill';

export function textSize(value:number){
 return Number.isFinite(value)?Math.max(TEXT_SIZE_MIN,Math.min(TEXT_SIZE_MAX,value)):TEXT_SIZE_DEFAULT;
}

// Keep the inner text measure proportional to the font, while leaving the
// margins in pixels. The stage (including a side panel, if any) caps the result.
export function readingPaperWidth(
 prefs:{fontSize?:number;textWidth?:number;margin?:number;textWidthMode?:TextWidthMode},
 {viewportFit=false,followSize=true}:{viewportFit?:boolean;followSize?:boolean}={},
):number|null{
 if(viewportFit||followSize&&prefs.textWidthMode==='fill')return null;
 const width=Number.isFinite(prefs.textWidth)?Math.max(480,Math.min(1600,prefs.textWidth!)):TEXT_WIDTH_DEFAULT;
 if(!followSize||prefs.textWidthMode==='fixed')return width;
 const insets=2*(Number.isFinite(prefs.margin)?Math.max(16,Math.min(80,prefs.margin!)):36);
 return Math.round(insets+(width-insets)*textSize(prefs.fontSize??TEXT_SIZE_DEFAULT)/TEXT_SIZE_DEFAULT);
}

// Keep a character on the first visible line in place while the browser reflows
// the same text nodes. The paragraph fallback also works in older WebViews.
export function captureTextPosition(view:HTMLElement):(()=>void)|null{
 if(!view.querySelector('.reading-text'))return null;
 if(view.scrollTop<=1)return ()=>{view.scrollTop=0;};
 const bounds=view.getBoundingClientRect();
 const paragraph=Array.from(view.querySelectorAll<HTMLElement>('[data-paragraph]')).find(element=>{
  const box=element.getBoundingClientRect();return box.bottom>bounds.top+4&&box.top<bounds.bottom;
 });
 if(!paragraph)return null;
 const box=paragraph.getBoundingClientRect();
 const inside=Math.max(0,Math.min(1,(bounds.top-box.top)/Math.max(1,box.height)));
 const offset=box.top-bounds.top;
 const doc=view.ownerDocument;
 let range:Range|null=null;
 try{
  // Measure text directly: a settings drawer may cover it, so hit testing
  // (caretPositionFromPoint) would return the drawer instead of the book.
  const walker=doc.createTreeWalker(paragraph,NodeFilter.SHOW_TEXT);
  for(let node=walker.nextNode();node;node=walker.nextNode()){
   const length=node.textContent?.length||0;if(!length)continue;
   const candidate=doc.createRange();candidate.selectNodeContents(node);
   const textBox=candidate.getBoundingClientRect();
   if(!textBox.height||textBox.bottom<=bounds.top+4)continue;
   let start=0,end=length-1;
   while(start<end){
    const middle=Math.floor((start+end)/2);
    candidate.setStart(node,middle);candidate.setEnd(node,middle+1);
    if(candidate.getBoundingClientRect().bottom>bounds.top+4)end=middle;else start=middle+1;
   }
   candidate.setStart(node,start);candidate.setEnd(node,start+1);range=candidate;break;
  }
 }catch{range=null;}
 const line=range?.getBoundingClientRect();
 const lineOffset=line?.height?line.top-bounds.top:undefined;
 return ()=>{
  if(!view.isConnected)return;
  const nextBounds=view.getBoundingClientRect();
  if(range?.startContainer.isConnected&&lineOffset!==undefined){
   const next=range.getBoundingClientRect();
   if(next.height){view.scrollTop+=next.top-nextBounds.top-lineOffset;return;}
  }
  if(paragraph.isConnected){
   const next=paragraph.getBoundingClientRect();
   view.scrollTop+=next.top-nextBounds.top+(offset<0?inside*next.height:-offset);
  }
 };
}
