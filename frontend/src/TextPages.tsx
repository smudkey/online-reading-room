import {forwardRef,useEffect,useImperativeHandle,useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import type {Content,Note,Preferences} from './api';
import {measureTextWindow,paintTextPage} from './textPageLayout';
import {beforeCursor,compareCursor,normalizeCursor,pageAt,referencePageAt,referenceTextPages,relativeTextPage,type TextCursor,type TextPage} from './textWindow';
import {buildTextStructure,insertPdfFigures,mergeTextOutline,type TextOutlineItem} from './textStructure';
import type {PdfReflowFigure} from './pdfReflowFigures';
import {notify} from './api';
import type {TextMatch} from './readerSearch';
import {pageColumns} from './readerSpread';
import {textIndexSignature,textIndexStyles,type TextIndexStore} from './textIndexProfile';
import {indexPassageMarks} from './textPagination';

const noMarks=new Map();

export type TextAnchor={section:number;paragraph:number;offset:number};
export type TextLocation={anchor:TextAnchor;page:number;pages:number;referencePage?:number;referencePages?:number;fraction:number;screenKey?:string;pending?:boolean;canPrevious?:boolean;canNext?:boolean};
export type TextPagesHandle={turn:(direction:number)=>void;seek:(fraction:number)=>void;page:(index:number)=>void;locate:(anchor:TextAnchor&{align?:'start'})=>void;location:()=>TextLocation};
type Props={sections:Content['sections'];title:string;pdf:boolean;format?:string;figures?:readonly PdfReflowFigure[];onFigure?:(figure:PdfReflowFigure,failed:boolean)=>void;outline?:Content['outline'];onOutline?:(items:TextOutlineItem[])=>void;prefs:Preferences;notes:Note[];search?:TextMatch;allowSpread?:boolean;initial:TextAnchor;onLocation:(location:TextLocation)=>void;suspended?:boolean;indexStore?:TextIndexStore;onIndexProgress?:(percent:number)=>void};
type Target={kind:'page'|'fraction';value:number};

export default forwardRef<TextPagesHandle,Props>(function TextPages({sections,title,pdf,format,figures,onFigure,outline:originalOutline,onOutline,prefs,notes,search,allowSpread=false,initial,onLocation,suspended=false,indexStore,onIndexProgress},ref){
 const frame=useRef<HTMLDivElement>(null),measurement=useRef<HTMLDivElement>(null),strip=useRef<HTMLElement>(null),visible=useRef<HTMLElement>(null);
 const anchor=useRef<TextAnchor>(initial),callback=useRef(onLocation);callback.current=onLocation;
 const inputs=useRef({suspended,indexStore,onIndexProgress});inputs.current={suspended,indexStore,onIndexProgress};
 const state=useRef<TextLocation>({anchor:initial,page:0,pages:1,fraction:0,pending:true});
 const [location,setLocation]=useState(state.current),[error,setError]=useState(''),[columns,setColumns]=useState<1|2>(1);
 const model=useMemo(()=>buildTextStructure(sections,title,format||(pdf?'pdf':'txt')),[sections,title,pdf,format]);
 const blocks=useMemo(()=>pdf&&figures?.length?insertPdfFigures(model.blocks,figures):model.blocks,[model.blocks,pdf,figures]);
 const reference=useMemo(()=>referenceTextPages(blocks,pdf?sections.length:undefined),[blocks,pdf,sections.length]);
 const outline=useMemo(()=>mergeTextOutline(model.outline,originalOutline),[model,originalOutline]);
 useEffect(()=>onOutline?.(outline),[outline,onOutline]);
 const source=useMemo(()=>{
  const byKey=new Map<string,number>(),bySection=new Map<number,number>(),offsets=[0];
  blocks.forEach((block,index)=>{byKey.set(`${block.section}:${block.paragraph}`,index);if(!bySection.has(block.section))bySection.set(block.section,index);offsets.push(offsets[index]+block.text.length+1);});
  return{byKey,bySection,offsets};
 },[blocks]);
 const marks=useMemo(()=>indexPassageMarks(blocks,notes),[blocks,notes]);
 const job=useRef({generation:0,timer:0,paint:0,width:0,height:0,columns:1 as 1|2,ready:false,pages:[] as TextPage[],nearby:[] as TextPage[],current:null as TextPage|null,back:[] as TextPage[],forward:[] as TextPage[],requested:null as Target|null});
 const toCursor=(target:TextAnchor)=>{
  const block=source.byKey.get(`${target.section}:${target.paragraph}`)??source.bySection.get(target.section)??0;
  return normalizeCursor(blocks,{block,offset:Math.max(0,Math.min(Math.max(0,(blocks[block]?.text.length||1)-1),target.offset||0))});
 };
 const toAnchor=(cursor:TextCursor):TextAnchor=>{
  const block=blocks[Math.min(cursor.block,Math.max(0,blocks.length-1))];
  return{section:block?.section||0,paragraph:block?.paragraph??0,offset:cursor.offset};
 };
 const publish=(page:TextPage,preserve=false,repaint=true)=>{
  if(!visible.current)return;
  const c=job.current;if(!preserve)anchor.current=toAnchor(page.start);
  if(repaint)paintTextPage(visible.current,blocks,marks,page,search);c.current=page;
  const target=toCursor(anchor.current),index=c.ready?pageAt(c.pages,page.start):state.current.page;
  const total=c.ready?Math.max(1,c.pages.length):state.current.pages;
  const fraction=c.ready?(total>1?index/(total-1):1):(source.offsets[target.block]+target.offset)/Math.max(1,source.offsets.at(-1)||1);
  const next={anchor:{...anchor.current},page:index,pages:total,screenKey:[page.start.block,page.start.offset,page.end.block,page.end.offset].join(':'),referencePage:referencePageAt(reference,preserve?target:page.start),referencePages:reference.length,fraction,pending:!c.ready,canPrevious:compareCursor(page.start,{block:0,offset:0})>0,canNext:compareCursor(page.end,{block:blocks.length,offset:0})<0};
  state.current=next;setLocation(next);callback.current(next);
 };
 const capacity=()=>{
  const c=job.current,font=prefs.fontSize||20;
  return Math.max(1000,Math.ceil(c.width/Math.max(6,font*.65))*Math.ceil(c.height/(font*(prefs.lineHeight||1.9))));
 };
 const measure=(start:TextCursor,budget=Math.max(8000,capacity()*6))=>{
  const c=job.current;
  const sample=measureTextWindow(strip.current!,blocks,noMarks,start,c.width/c.columns,budget);
  if(c.columns===1)return sample;
  const sealed=pageColumns(sample.sealed,2,sample.eof);
  return {...sample,pages:pageColumns(sample.pages,2,true),sealed,next:sealed.at(-1)?.end??start};
 };
 const preview=(target:TextCursor)=>{
  if(!job.current.width||!strip.current)return;
  const window=measure(beforeCursor(blocks,target,capacity()*2),Math.max(4000,capacity()*4));job.current.nearby=window.eof?window.pages:window.sealed;
  const page=window.pages[pageAt(window.pages,target)];if(page)publish(page,true);
 };
 const seek=(target:Target)=>{
  const c=job.current;if(inputs.current.suspended||!c.width||target.kind==='fraction'&&!c.ready){c.requested=target;return;}
  c.back=[];c.forward=[];
  if(target.kind==='page'){
   const start=Number.isSafeInteger(target.value)?reference[target.value]:undefined;
   if(!start){notify(`请输入 1 至 ${reference.length} 的页码。`);if(c.current)publish(c.current,true,false);return;}
   const result=measure(start),page=result.pages[0];
   if(page){c.nearby=result.eof?result.pages:result.sealed;publish(page);}
   return;
  }
  const raw=target.value*(c.pages.length-1);
  const index=Math.max(0,Math.min(c.pages.length-1,Math.round(raw))),page=c.pages[index];if(page)publish(page);
 };
 const turn=(direction:number)=>{
  const c=job.current;if(!c.current)return;
  const traveled=direction>0?c.back:c.forward,revisit=direction>0?c.forward:c.back;
  const display=c.current;
  const turnTo=(page:TextPage)=>{traveled.push(display);if(traveled.length>24)traveled.shift();publish(page);};
  const known=revisit.pop();if(known){turnTo(known);return;}
  if(c.ready){
   // The fast preview may have different boundaries from the book's final
   // index. Transition from its actual source edges, without repeating text.
   const next=relativeTextPage(c.pages,c.current,direction);if(next)turnTo(next);
   return;
  }
  const index=pageAt(c.nearby,c.current.start),near=c.nearby[index+direction];
  if(near&&compareCursor(near.start,c.current.start)!==0){turnTo(near);return;}
  if(direction>0&&c.current.end.block<blocks.length){const window=measure(c.current.end),pages=window.eof?window.pages:window.sealed;c.nearby.push(...pages);if(pages[0])turnTo(pages[0]);}
  else if(direction<0&&compareCursor(c.current.start,{block:0,offset:0})>0){
   const end=c.current.start,window=measure(beforeCursor(blocks,end,capacity()*3,24)),at=pageAt(window.pages,end),candidate=window.pages[at];
   const page=candidate&&compareCursor(candidate.start,end)<0?{start:candidate.start,end}:window.pages[at-1];
   if(page){c.nearby=[...window.pages.filter(p=>compareCursor(p.end,page.start)<=0),page,...c.nearby];turnTo(page);}
  }
 };
 const fail=(reason:unknown)=>{setError(reason instanceof Error?reason.message:'文字分页未完成，请调整字号后重试。');};
 const repaginate=()=>{
  const view=frame.current,host=measurement.current,article=strip.current;if(!view||!host||!article||!view.clientWidth||!view.clientHeight)return;
  if(inputs.current.suspended)return;
  const c=job.current;clearTimeout(c.timer);cancelAnimationFrame(c.paint);const generation=++c.generation;
  c.width=view.clientWidth;c.height=view.clientHeight;
  c.columns=allowSpread?2:1;
  setColumns(c.columns);c.ready=false;c.pages=[];c.nearby=[];c.back=[];c.forward=[];setError('');
  const store=inputs.current.indexStore,signature=store?textIndexSignature(store.source,c.width,c.height,prefs)+(c.columns===2?':spread':'')+(pdf?':pdf-structure-v2':''):'';
  store?.profile?.({width:c.width,height:c.height,windowWidth:innerWidth,windowHeight:innerHeight});
  const report=(percent:number)=>{inputs.current.onIndexProgress?.(percent);store?.report?.(percent);};
  report(0);
  host.style.width=c.width+'px';host.style.height=c.height+'px';host.style.display='block';
  const figureHeight=Math.max(42,Math.round(c.height*.47))+'px';
  article.style.setProperty('--pdf-reflow-figure-height',figureHeight);
  visible.current?.style.setProperty('--pdf-reflow-figure-height',figureHeight);
  // Paint a small nearby sample first. Build the exact page index in separate
  // tasks so another zoom, toolbar action or page turn can interrupt it.
  try{preview(toCursor(anchor.current));}catch(error){fail(error);return;}
  let cursor:TextCursor={block:0,offset:0};
  const complete=(pages:TextPage[],cached=false)=>{
   c.pages=pages;c.ready=true;report(100);
   if(!cached&&store&&!figures?.length&&pages.length)void store.save(signature,pages).catch(()=>{});
   if(c.requested&&!inputs.current.suspended){const target=c.requested;c.requested=null;seek(target);}
   else if(c.current)publish(c.current,true,false);
  };
  const step=()=>{
   if(generation!==job.current.generation||!view.isConnected)return;
   try{
    const sample=measure(cursor);if(!sample.eof&&compareCursor(cursor,sample.next)>=0){fail('当前窗口无法完成分页，请切换栏数或调整字号。');return;}c.pages.push(...sample.sealed);cursor=sample.next;
    if(!sample.eof){
     const total=source.offsets.at(-1)||1,offset=(source.offsets[cursor.block]??total)+cursor.offset;
     report(Math.min(99,Math.floor(offset/total*100)));c.timer=window.setTimeout(step,0);return;
    }
    complete(c.pages);
   }catch(error){fail(error);}
  };
  const start=()=>{if(generation===c.generation&&view.isConnected)c.timer=window.setTimeout(step,75);};
  if(!store||figures?.length){start();return;}
  void store.load(signature).then(pages=>{
   if(generation!==c.generation||!view.isConnected)return;
   if(pages?.length)complete(pages,true);else start();
  }).catch(start);
 };
 const locate=(target:TextAnchor&{align?:'start'})=>{
  anchor.current={section:target.section,paragraph:target.paragraph,offset:target.offset};const c=job.current;c.back=[];c.forward=[];
  if(target.align==='start'&&c.width){const sample=measure(toCursor(target));c.nearby=sample.eof?sample.pages:sample.sealed;if(sample.pages[0])publish(sample.pages[0],true);return;}
  if(c.ready){const page=c.pages[pageAt(c.pages,toCursor(target))];if(page)publish(page,true);}else preview(toCursor(target));
 };
 const actions=useRef({repaginate,turn,seek,locate});actions.current={repaginate,turn,seek,locate};
 useImperativeHandle(ref,()=>({turn:direction=>actions.current.turn(direction),seek:fraction=>actions.current.seek({kind:'fraction',value:fraction}),page:index=>actions.current.seek({kind:'page',value:index}),locate:target=>actions.current.locate(target),location:()=>state.current}),[]);
 useLayoutEffect(()=>{
  const c=job.current;clearTimeout(c.timer);cancelAnimationFrame(c.paint);c.generation++;
  if(!suspended)c.paint=requestAnimationFrame(()=>actions.current.repaginate());
 },[blocks,prefs.fontSize,prefs.font,prefs.lineHeight,prefs.margin,prefs.textWidth,prefs.textWidthMode,suspended,allowSpread]);
 useLayoutEffect(()=>{
  // Highlight backgrounds do not need a new pagination job.
  const page=job.current.current;
  if(page&&visible.current&&page.start.block<blocks.length&&page.end.block<=blocks.length)
   paintTextPage(visible.current,blocks,marks,page,search);
 },[marks,search]);
 useEffect(()=>{
  const view=frame.current;if(!view)return;
  const observer=new ResizeObserver(()=>{const c=job.current;if(view.clientWidth===c.width&&view.clientHeight===c.height)return;cancelAnimationFrame(c.paint);c.paint=requestAnimationFrame(()=>actions.current.repaginate());});observer.observe(view);
  let active=true;if(document.fonts?.status==='loading')void document.fonts.ready.then(()=>{if(active)actions.current.repaginate();});
  return()=>{active=false;observer.disconnect();const c=job.current;c.generation++;clearTimeout(c.timer);cancelAnimationFrame(c.paint);};
 },[]);
 const measureStyle=textIndexStyles(prefs) as CSSProperties;
 return <><div ref={frame} className="text-page-window" data-columns={columns} data-page={location.page+1} data-pages={location.pages} data-pagination-state={location.pending?'updating':'ready'} aria-label={location.pending?'文字分页，正在更新页数':`文字分页，第 ${location.page+1} 页，共 ${location.pages} 页`}><article ref={visible} className={'reading-text text-page-content text-page-visible'+(pdf?' pdf-continuous':'')} aria-label="本页文字" onClick={event=>{
  const button=(event.target instanceof Element?event.target.closest<HTMLElement>('[data-pdf-figure-block]'):null);
  const figure=button&&blocks[Number(button.dataset.pdfFigureBlock)]?.figure;
  if(figure&&button){event.stopPropagation();onFigure?.(figure,button.hasAttribute('data-failed'));}
 }}/>{error&&<p className="error text-pagination-error" role="alert">{error}</p>}</div>{createPortal(<div ref={measurement} className="reader-refined text-pagination-measure-host" style={measureStyle} aria-hidden="true"><article ref={strip} className={'reading-text text-page-content text-page-measure'+(pdf?' pdf-continuous':'')}/></div>,document.body)}</>;
});
