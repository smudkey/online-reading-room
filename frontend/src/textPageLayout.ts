import {findPageBlock,firstOffsetOnPage,type PassageMark} from './textPagination';
import type {TextMatch} from './readerSearch';
import type {StructuredTextBlock} from './textStructure';
import type {PdfReflowFigure} from './pdfReflowFigures';
import {compareCursor,normalizeCursor,sealPages,windowSlices,type TextCursor,type TextPage,type TextSlice} from './textWindow';

export type TextMarks=ReadonlyMap<string,readonly PassageMark[]>;
export type WindowLayout={pages:TextPage[];sealed:TextPage[];next:TextCursor;eof:boolean};

// Every offset refers to the original paragraph, including slices beginning
// inside a highlight. Both measurement and visible pages use these fragments.
function visiblePrefix(block:StructuredTextBlock){
 // Ordered markers remain in the text, including Markdown's original number.
 return block.kind==='list'&&/^\s*\d+[.)、]/u.test(block.text)?0:block.hiddenPrefix??0;
}

function appendSourceRange(element:HTMLElement,doc:Document,block:StructuredTextBlock,slice:TextSlice,marks:TextMarks,search?:TextMatch){
 const current=search?.section===block.section&&search.paragraph===block.paragraph?search:undefined;
 const append=(node:HTMLElement,start:number,end:number)=>{
  const left=Math.max(start,current?.offset??end),right=Math.min(end,current?current.offset+current.length:start);
  if(left>=right){node.append(block.text.slice(start,end));return;}
  if(left>start)node.append(block.text.slice(start,left));
  const result=doc.createElement('span');result.dataset.searchHit='';result.textContent=block.text.slice(left,right);node.append(result);
  if(right<end)node.append(block.text.slice(right,end));
 };
 const prefix=Math.min(slice.end,Math.max(slice.start,visiblePrefix(block)));
 if(prefix>slice.start){
  const syntax=doc.createElement('span');syntax.className='text-source-syntax';syntax.style.display='none';syntax.textContent=block.text.slice(slice.start,prefix);element.append(syntax);
 }
 let cursor=prefix;
 for(const note of marks.get(`${block.section}:${block.paragraph}`)??[]){
  const from=Math.max(cursor,note.start),to=Math.min(slice.end,note.end);
  if(to<=from)continue;
  if(from>cursor)append(element,cursor,from);
  const mark=doc.createElement('mark');
  if(note.remark)mark.title=note.remark;
  if(note.important)mark.dataset.important='';
  append(mark,from,to);element.append(mark);cursor=to;
 }
 if(cursor<slice.end)append(element,cursor,slice.end);
}

function appendSourceText(element:HTMLElement,doc:Document,block:StructuredTextBlock,slice:TextSlice,marks:TextMarks,search?:TextMatch){
 const split=block.pdfBreakAfter;
 if(!split||slice.start>=split){appendSourceRange(element,doc,block,slice,marks,search);return;}
 const heading=doc.createElement('span');heading.className='pdf-reflow-inline-heading';
 heading.setAttribute('role','heading');heading.setAttribute('aria-level','3');
 appendSourceRange(heading,doc,block,{...slice,end:Math.min(slice.end,split)},marks,search);element.append(heading);
 if(slice.end>split)appendSourceRange(element,doc,block,{...slice,start:split},marks,search);
}

function figureElement(doc:Document,figure:PdfReflowFigure,block:number,visible:boolean){
 const frame=doc.createElement('figure');frame.className='pdf-reflow-figure';
 frame.dataset.readingBlock='';frame.dataset.sourceBlock=String(block);frame.dataset.sourceStart='0';frame.dataset.pdfFigure='';
 frame.style.setProperty('--figure-ratio',String(figure.width/figure.height));
 if(visible){
  const open=doc.createElement('button');open.type='button';open.dataset.pdfFigureBlock=String(block);
  const english=doc.documentElement.lang==='en';
  open.setAttribute('aria-label',english?'Enlarge original figure from page '+(figure.section+1):'放大原第 '+(figure.section+1)+' 页的图表');
  const img=doc.createElement('img');img.alt='';img.src=figure.src;img.loading='lazy';img.decoding='async';
  img.addEventListener('error',()=>{open.dataset.failed='';open.textContent=english?'Open original page':'查看原页图表';},{once:true});
  open.append(img);frame.append(open);
 }
 return frame;
}

function sliceElement(doc:Document,block:StructuredTextBlock,slice:TextSlice,marks:TextMarks,search?:TextMatch){
 const element=doc.createElement('span');
 element.className='text-source-fragment';
 element.dataset.readingBlock='';element.dataset.section=String(block.section);element.dataset.paragraph=String(block.paragraph);
 element.dataset.sourceBlock=String(slice.block);element.dataset.sourceStart=String(slice.start);
 if(slice.start)element.dataset.textStart=String(slice.start);
 if(slice.end<block.text.length)element.dataset.textClipped='true';
 if(block.missing)element.classList.add('missing-text');
 if(block.hidden){element.style.display='none';element.setAttribute('aria-hidden','true');}
 appendSourceText(element,doc,block,slice,marks,search);
 return element;
}

function sameGroup(left:StructuredTextBlock|undefined,right:StructuredTextBlock|undefined){
 return !!left&&!!right&&left.kind===right.kind&&left.group===right.group&&left.section===right.section&&(left.kind!=='heading'||left.level===right.level);
}

function styleWrapper(element:HTMLElement,target:HTMLElement,blocks:readonly StructuredTextBlock[],slice:TextSlice){
 const block=blocks[slice.block],continued=slice.start>0||sameGroup(blocks[slice.block-1],block);
 const endsGroup=slice.end===block.text.length&&!sameGroup(block,blocks[slice.block+1]);
 element.style.fontSize=`${block.fontScale??1}em`;
 element.style.marginTop=`${continued?0:block.spaceBefore??0}em`;
 element.style.marginBottom=`${endsGroup?block.spaceAfter??.8:0}em`;
 element.style.textIndent='0';
 if(block.align)element.style.textAlign=block.align;
 if(block.insetStart)element.style.marginInlineStart=`min(${block.insetStart}em, 12%)`;
 if(block.insetEnd)element.style.marginInlineEnd=`min(${block.insetEnd}em, 12%)`;
 if(block.lineScale!==undefined)element.style.lineHeight=`calc(var(--reading-line, 1.9) * ${block.lineScale})`;
 if(continued)element.dataset.textContinued='true';
 // TXT preserves leading whitespace. PDF collapses ASCII indentation, while
 // ideographic spaces still occupy their original visible width.
 const originalIndent=/^\s*\u3000/u.test(block.text)||(!target.classList.contains('pdf-continuous')&&/^[\t ]/u.test(block.text));
 if(block.kind==='paragraph'&&!continued&&!originalIndent&&(block.firstIndent!==undefined||block.indent))element.style.textIndent=`${block.firstIndent??2}em`;
 if(block.kind==='list'&&!continued){
  const explicitMarker=/^\s*(?:\d+[.)、]|[-+*•·]|[（(]\d+[）)])\s*/u.test(block.text);
  if((block.hiddenPrefix??0)>0&&visiblePrefix(block)>0||!explicitMarker)element.dataset.marker=block.marker||'•';
 }
}

function paintSlices(target:HTMLElement,blocks:readonly StructuredTextBlock[],marks:TextMarks,slices:readonly TextSlice[],search?:TextMatch,visible=false){
 const fragment=target.ownerDocument.createDocumentFragment();
 const doc=target.ownerDocument;
 let wrapper:HTMLElement|undefined,previous:TextSlice|undefined,lastVisible:TextSlice|undefined,hasVisible=false,wrapperScale=1;
 const finish=()=>{if(wrapper&&!hasVisible)wrapper.style.display='none';};
 for(const slice of slices){
  const block=blocks[slice.block];
  if(block.figure){
   finish();wrapper=undefined;previous=undefined;lastVisible=undefined;hasVisible=false;
   fragment.append(figureElement(doc,block.figure,slice.block,visible));continue;
  }
  const source=sliceElement(doc,block,slice,marks,search);
  const joined=wrapper&&previous&&previous.block+1===slice.block&&sameGroup(blocks[previous.block],block);
  if(!joined){
   finish();hasVisible=false;lastVisible=undefined;wrapperScale=block.fontScale??1;
   if(block.kind==='heading'){
    wrapper=doc.createElement(`h${Math.max(1,Math.min(6,block.level??1))}`);
    wrapper.className='text-reflow-heading';
   }else{
    wrapper=doc.createElement(block.kind==='quote'?'blockquote':block.kind==='code'?'pre':'p');
    wrapper.className=block.kind==='paragraph'?'text-source-paragraph':`text-reflow-${block.kind}`;
   }
   styleWrapper(wrapper,target,blocks,slice);fragment.append(wrapper);
  }else{
   const endsGroup=slice.end===block.text.length&&!sameGroup(block,blocks[slice.block+1]);
   wrapper!.style.marginBottom=`${endsGroup?block.spaceAfter??.8:0}em`;
  }
  if(lastVisible&&!block.hidden){
    const before=blocks[lastVisible.block].text.slice(lastVisible.start,lastVisible.end),after=block.text.slice(Math.max(slice.start,visiblePrefix(block)),slice.end);
    if(block.kind==='code')wrapper!.append(doc.createTextNode('\n'));
    else if(block.separator==='\n')wrapper!.append(doc.createElement('br'));
    else if(block.separator!==undefined)wrapper!.append(doc.createTextNode(block.separator));
    else if(/[A-Za-z0-9\u00c0-\u024f,;:!?.)\]”’"']$/u.test(before)&&/^[A-Za-z0-9\u00c0-\u024f(\[“‘"']/u.test(after))wrapper!.append(doc.createTextNode(' '));
  }
  source.style.fontSize=`${(block.fontScale??1)/wrapperScale}em`;
  if(block.weight!==undefined)source.style.fontWeight=String(block.weight);
  if(block.italic!==undefined)source.style.fontStyle=block.italic?'italic':'normal';
  wrapper!.append(source);
  if(!block.hidden){hasVisible=true;lastVisible=slice;}
  previous=slice;
 }
 finish();
 target.replaceChildren(fragment);
}

export function paintTextPage(target:HTMLElement,blocks:readonly StructuredTextBlock[],marks:TextMarks,page:TextPage,search?:TextMatch){
 const slices:TextSlice[]=[];
 for(let block=page.start.block;block<blocks.length&&block<=page.end.block;block++){
  const start=block===page.start.block?page.start.offset:0,end=block===page.end.block?page.end.offset:blocks[block].text.length;
  if(end>start)slices.push({block,start,end});
 }
 paintSlices(target,blocks,marks,slices,search,true);
}

export function measureTextWindow(article:HTMLElement,blocks:readonly StructuredTextBlock[],marks:TextMarks,start:TextCursor,width:number,charBudget=8000):WindowLayout{
 const originStart=normalizeCursor(blocks,start);
 let budget=charBudget,nodeLimit=96;
 // Wider/taller screens may need a larger sample before two trailing pages
 // can be carried into the next task without an artificial paragraph ending.
 for(let attempt=0;attempt<12;attempt++,budget*=2,nodeLimit*=2){
  const window=windowSlices(blocks,originStart,budget,nodeLimit);
  paintSlices(article,blocks,marks,window.slices);
  const style=getComputedStyle(article),gap=parseFloat(style.paddingLeft)+parseFloat(style.paddingRight);
  article.style.width=width+'px';article.style.columnWidth=Math.max(1,width-gap)+'px';article.style.columnGap=gap+'px';
  const count=Math.max(1,Math.ceil((article.scrollWidth-1)/width)),origin=article.getBoundingClientRect().left;
  const column=(rect:DOMRect)=>Math.max(0,Math.floor((rect.left-origin+1)/width));
  const entries=Array.from(article.querySelectorAll<HTMLElement>('[data-reading-block]')).flatMap(element=>{
   const box=element.getBoundingClientRect(),block=Number(element.dataset.sourceBlock),start=Number(element.dataset.sourceStart);
   if(blocks[block].hidden||!box.height||!box.width)return[];
   const slice={block,start,end:start+(blocks[block].figure?1:element.textContent?.length??0)};
   return[{element,slice,first:column(box),last:Math.max(0,Math.floor((box.right-origin-1)/width))}];
  });
  const runs=new WeakMap<HTMLElement,{node:Node;start:number;length:number}[]>();
  const rangeAt=(element:HTMLElement,offset:number)=>{
   const sourceBlock=blocks[Number(element.dataset.sourceBlock)],sourceStart=Number(element.dataset.sourceStart);
   offset=Math.max(offset,visiblePrefix(sourceBlock)-sourceStart);
   let texts=runs.get(element);
   if(!texts){
    texts=[];let offset=0;const walker=article.ownerDocument.createTreeWalker(element,NodeFilter.SHOW_TEXT);
    for(let node=walker.nextNode();node;node=walker.nextNode()){const length=node.textContent?.length||0;if(length)texts.push({node,start:offset,length});offset+=length;}
    runs.set(element,texts);
   }
   const run=texts.find(run=>offset<run.start+run.length)||texts.at(-1);if(!run)return null;
   const at=Math.max(0,Math.min(run.length-1,offset-run.start)),range=article.ownerDocument.createRange();range.setStart(run.node,at);range.setEnd(run.node,at+1);return range;
  };
  const starts:TextCursor[]=[originStart];
  for(let page=1;page<count;page++){
   const entry=findPageBlock(entries,page);if(!entry)continue;
   const offset=firstOffsetOnPage(entry.slice.end-entry.slice.start,page,offset=>{
    const range=rangeAt(entry.element,offset);return range?column(range.getBoundingClientRect()):page;
   });
   const cursor=normalizeCursor(blocks,{block:entry.slice.block,offset:entry.slice.start+offset});
   if(compareCursor(cursor,starts[starts.length-1])>0&&compareCursor(cursor,window.end)<0)starts.push(cursor);
  }
  const sealed=sealPages(starts,window.end,window.eof);
  if(sealed.needsMore)continue;
  return{pages:sealPages(starts,window.end,true).pages,sealed:sealed.pages,next:sealed.next,eof:window.eof};
 }
 throw new Error('当前窗口无法完成文字分页，请调整字号或窗口大小后重试。');
}
