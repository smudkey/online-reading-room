import {useEffect,useMemo,useRef,useState,type PointerEvent} from 'react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import './pdfTextLayer.css';
import {notify,type Note} from './api';
import {findPdfInk,pdfEffectiveFit,pdfPageWindow,pdfPairFits,pdfSpreadGap,pdfUncropped,pdfWindowScale,type PdfCrop,type PdfFitPreference,type PdfPageWindow,type PdfSpread} from './pdfLayout';

pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;
type Props={versionId:string;localFile?:string;page:number;total?:number;zoom:number;region:boolean;notes:Note[];
 onRegion:(rect:number[],page:number)=>void;onLayout?:(window:PdfPageWindow)=>void;onReady?:(window:PdfPageWindow)=>void;
 fit?:PdfFitPreference;spread?:PdfSpread;canSpread?:boolean;mobile?:boolean;crop?:boolean};
type Sheet={page:number;source:pdfjs.PDFPageProxy;w:number;h:number;crop:PdfCrop};
type Prepared={document:pdfjs.PDFDocumentProxy;first:number;last:number;crop:boolean;sheets:Sheet[]};
type RenderToken=object;
const pdfChunk=256*1024;
const maxPdfChunk=1024*1024;

async function onlinePdfSource(url:string,controller:AbortController,onError:(error:Error)=>void){
 const {signal}=controller;
 // Request a bounded private slice without an HTTP Range header. Some clients
 // or proxies intercept PDF range responses even when the file is requested by JS.
 const fetchRange=(begin:number,end:number)=>fetch(`${url}?offset=${begin}&size=${end-begin}`,{
  signal,cache:'no-store',credentials:'same-origin',
 });
 const first=await fetchRange(0,pdfChunk);
 const range=first.headers.get('X-Reader-PDF-Range');
 if(first.status===200&&!range&&first.headers.get('Content-Type')?.startsWith('application/pdf'))
  return {data:new Uint8Array(await first.arrayBuffer())}; // Compatibility with a server that predates slices.
 const limit=/^bytes 0-(\d+)\/(\d+)$/.exec(range||'');
 const length=limit?Number(limit[2]):0;
 if(first.status!==200||!limit||!Number.isSafeInteger(length)||length<1||Number(limit[1])+1!==Math.min(pdfChunk,length)){
  void first.body?.cancel().catch(()=>{});
  throw new Error('暂时无法读取 PDF 数据（'+first.status+'）');
 }
 const data=new Uint8Array(await first.arrayBuffer()),revision=first.headers.get('ETag');
 if(data.length!==Math.min(pdfChunk,length))throw new Error('PDF 数据未完整接收');
 if(data.length===length)return {data};
 const loadRange=async(begin:number,end:number)=>{
  const result=new Uint8Array(end-begin);
  for(let offset=begin;offset<end;offset+=maxPdfChunk){
   const next=Math.min(end,offset+maxPdfChunk);
   const response=await fetchRange(offset,next);
   if(response.status!==200||response.headers.get('X-Reader-PDF-Range')!==`bytes ${offset}-${next-1}/${length}`||
     (revision&&response.headers.get('ETag')!==revision)){
    void response.body?.cancel().catch(()=>{});
    throw new Error('PDF 内容或阅读权限已变更，请重新打开图书');
   }
   const bytes=new Uint8Array(await response.arrayBuffer());
   if(bytes.length!==next-offset)throw new Error('PDF 数据未完整接收，请重新打开图书');
   result.set(bytes,offset-begin);
  }
  return result;
 };
 class BookRanges extends pdfjs.PDFDataRangeTransport{
  requestDataRange(begin:number,end:number){
   void loadRange(begin,end).then(bytes=>{
    if(!signal.aborted)this.onDataRange(begin,bytes);
   }).catch(error=>{if(!signal.aborted)onError(error);});
  }
  abort(){controller.abort();}
 }
 return {range:new BookRanges(length,data,true),disableStream:true,disableAutoFetch:true,rangeChunkSize:pdfChunk};
}

function visibleSize(sheet:Sheet){return {w:sheet.w*sheet.crop.w,h:sheet.h*sheet.crop.h};}

export default function PdfPage({versionId,localFile,page,total,zoom,region,notes,onRegion,onLayout,onReady,
 fit='auto',spread='single',canSpread=false,mobile=false,crop=false}:Props){
 const outer=useRef<HTMLDivElement>(null),crops=useRef(new Map<number,PdfCrop>());
 const [space,setSpace]=useState({w:700,h:900}),[pdf,setPdf]=useState<pdfjs.PDFDocumentProxy|null>(null);
 const [prepared,setPrepared]=useState<Prepared>(),[error,setError]=useState('');
 const [ready,setReady]=useState<{token:RenderToken;pages:Record<number,boolean>}>();
 const callbacks=useRef({onLayout,onReady});callbacks.current={onLayout,onReady};
 useEffect(()=>{
  const element=outer.current,host=element?.parentElement;if(!element||!host)return;
  const measure=()=>{
   const style=getComputedStyle(element);
   const w=Math.max(120,element.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)-2);
   const h=Math.max(120,host.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom)-2);
   setSpace(old=>old.w===w&&old.h===h?old:{w,h});
  };
  const observer=new ResizeObserver(measure);observer.observe(element);observer.observe(host);measure();
  return()=>observer.disconnect();
 },[]);
 useEffect(()=>{
  let alive=true;setPdf(null);setError('');setPrepared(undefined);setReady(undefined);crops.current.clear();
  const controller=new AbortController();let task:ReturnType<typeof pdfjs.getDocument>|undefined;
  const fail=(reason:Error)=>{if(!alive||controller.signal.aborted)return;setError('PDF 文件未载入：'+reason.message);controller.abort();void task?.destroy().catch(()=>{});};
  const source=localFile?Promise.resolve({url:localFile}):onlinePdfSource('/api/versions/'+versionId+'/file',controller,fail);
  void source.then(input=>{
   if(!alive)return;
   task=pdfjs.getDocument({...input,enableXfa:false});
   return task.promise.then(value=>{if(alive&&!controller.signal.aborted)setPdf(value);});
  }).catch(fail);
  return()=>{alive=false;controller.abort();void task?.destroy().catch(()=>{});};
 },[versionId,localFile]);
 const lastAllowed=pdf?Math.min(pdf.numPages,total??pdf.numPages):Math.max(1,total??page);
 const currentPage=Math.max(1,Math.min(page,lastAllowed));
 const {first,last}=pdfPageWindow(currentPage,lastAllowed,canSpread);
 useEffect(()=>{
  if(!pdf)return;
  let alive=true;
  const thumbnails=new Set<ReturnType<pdfjs.PDFPageProxy['render']>>();
  setError('');
  const loadSheet=async(number:number):Promise<Sheet>=>{
   const source=await pdf.getPage(number);
   if(!alive)throw new Error('已取消');
   const {width:w,height:h}=source.getViewport({scale:1});
   let ink=crop?crops.current.get(number):pdfUncropped;
   if(!ink){
    const sample=source.getViewport({scale:280/Math.max(w,h)});
    const thumbnail=window.document.createElement('canvas');
    thumbnail.width=Math.ceil(sample.width);thumbnail.height=Math.ceil(sample.height);
    const task=source.render({canvas:thumbnail,viewport:sample,background:'#fff'});thumbnails.add(task);
    try{
     await task.promise;if(!alive)throw new Error('已取消');
     const image=thumbnail.getContext('2d',{willReadFrequently:true})?.getImageData(0,0,thumbnail.width,thumbnail.height);
     ink=(image&&findPdfInk(image.data,thumbnail.width,thumbnail.height))||pdfUncropped;
     if(crops.current.size>=300)crops.current.clear();
     crops.current.set(number,ink);
    }catch{ink=pdfUncropped;}
    finally{thumbnails.delete(task);}
   }
   return {page:number,source,w,h,crop:ink};
  };
  const numbers=first===last?[first]:[first,last];
  void Promise.allSettled(numbers.map(loadSheet)).then(results=>{
   if(!alive)return;
   setPrepared({document:pdf,first,last,crop,sheets:results.flatMap(result=>result.status==='fulfilled'?[result.value]:[])});
  });
  return()=>{alive=false;for(const task of thumbnails)task.cancel();};
 },[pdf,first,last,crop]);
 const active=prepared&&prepared.document===pdf&&prepared.first===first&&prepared.last===last&&prepared.crop===crop?prepared:undefined;
 const layout=useMemo(()=>{
  const sheets=active?.sheets;
  if(!sheets?.some(sheet=>sheet.page===currentPage))return;
  const base=sheets.map(sheet=>({w:sheet.w,h:sheet.h})); // A wide original stays a single even after cropping.
  const cropped=sheets.map(visibleSize);
  const two=pdfPairFits(base,space,spread,fit)&&pdfPairFits(cropped,space,spread,fit);
  const visible=two?sheets:sheets.filter(sheet=>sheet.page===currentPage);
  const sizes=visible.map(visibleSize),resolvedFit=pdfEffectiveFit(fit,visible.map(sheet=>({w:sheet.w,h:sheet.h})),!mobile&&space.w>=680);
  const scale=pdfWindowScale(sizes,space,resolvedFit)*zoom;
  return {visible,scale,fit:resolvedFit,window:{first:visible[0].page,last:visible[visible.length-1].page}};
 },[active,currentPage,space,spread,fit,zoom,mobile]);
 const token=useMemo<RenderToken>(()=>({}),[active,layout?.scale,layout?.window.first,layout?.window.last]);
 const latest=useRef(token);latest.current=token;
 const pages=ready?.token===token?ready.pages:undefined;
 const settled=!!layout&&layout.visible.every(sheet=>pages?.[sheet.page]!==undefined);
 const complete=settled&&layout.visible.every(sheet=>pages?.[sheet.page]);
 const onSettled=(page:number,drawn:RenderToken,success:boolean)=>{
  if(drawn===latest.current)setReady(old=>({token:drawn,pages:{...(old?.token===drawn?old.pages:{}),[page]:success}}));
 };
 const failed=active&&!layout;
 const start=layout?.window.first,end=layout?.window.last;
 useEffect(()=>{if(start!==undefined&&end!==undefined)callbacks.current.onLayout?.({first:start,last:end});},[currentPage,start,end]);
 useEffect(()=>{if(complete&&start!==undefined&&end!==undefined)callbacks.current.onReady?.({first:start,last:end});},[currentPage,complete,start,end,token]);
 return <div ref={outer} className={'pdf-outer'+(canSpread?' pdf-outer-wide':'')+(layout?.fit==='page'?' pdf-fit-page':'')}
  aria-busy={!settled&&!error&&!failed}>
  {!layout&&!error&&!failed&&<div className="loading pdf-render-progress" role="status">正在载入原第 {currentPage} 页…</div>}
  {(error||failed)&&<p role="alert" className="error">{error||'PDF 页面未载入，可尝试切换页面或重新打开文件。'}</p>}
  {layout&&<div className="pdf-sheets" data-pdf-spread={layout.visible.length===2||undefined} style={{gap:pdfSpreadGap}}>
   {layout.visible.map(sheet=><PdfSheet key={sheet.page} sheet={sheet} scale={layout.scale} token={token}
    pixelBudget={layout.visible.length===2?15_000_000:30_000_000} notes={notes} region={region}
    onSettled={onSettled} onRegion={onRegion}/>)}
  </div>}
 </div>;
}

function PdfSheet({sheet,scale,token,pixelBudget,notes,region,onSettled,onRegion}:{
 sheet:Sheet;scale:number;token:RenderToken;pixelBudget:number;notes:Note[];region:boolean;
 onSettled:(page:number,token:RenderToken,success:boolean)=>void;onRegion:Props['onRegion'];
}){
 const canvas=useRef<HTMLCanvasElement>(null),layer=useRef<HTMLDivElement>(null),origin=useRef<number[]|null>(null);
 const previousRender=useRef<ReturnType<pdfjs.PDFPageProxy['render']>|undefined>(undefined);
 const readyCallback=useRef(onSettled);readyCallback.current=onSettled;
 const [result,setResult]=useState<{token:RenderToken;error?:string}>(),[drag,setDrag]=useState<number[]|null>(null);
 const {page,source,w:baseWidth,h:baseHeight,crop:bounds}=sheet;
 const w=baseWidth*scale,h=baseHeight*scale;
 useEffect(()=>{
  let alive=true,render:ReturnType<pdfjs.PDFPageProxy['render']>|undefined,textLayer:pdfjs.TextLayer|undefined;
  const draw=async()=>{
   await previousRender.current?.promise.catch(()=>{});
   if(!alive||!canvas.current||!layer.current)return;
   const view=source.getViewport({scale}),cv=canvas.current,container=layer.current;
   const density=Math.min(devicePixelRatio,Math.sqrt(pixelBudget/(view.width*view.height)),8192/Math.max(view.width,view.height));
   cv.width=Math.max(1,Math.floor(view.width*density));cv.height=Math.max(1,Math.floor(view.height*density));
   container.replaceChildren();container.style.setProperty('--scale-factor',String(scale));container.style.setProperty('--total-scale-factor',String(scale));
   render=source.render({canvas:cv,viewport:view,transform:[density,0,0,density,0,0]});previousRender.current=render;
   await render.promise;if(!alive)return;
   setResult({token});readyCallback.current(page,token,true);
   // The page is ready to read independently of its selectable-text overlay.
   try{
    textLayer=new pdfjs.TextLayer({textContentSource:source.streamTextContent(),container,viewport:view});
    await textLayer.render();
    if(alive)container.querySelectorAll('span').forEach((item,index)=>item.setAttribute('data-word-anchor','pdf:p'+page+':s'+index));
   }catch{/* A missing text layer still leaves the original canvas readable. */}
  };
  void draw().catch(error=>{if(alive&&error.name!=='RenderingCancelledException'){setResult({token,error:'原第 '+page+' 页未载入：'+error.message});readyCallback.current(page,token,false);}});
  return()=>{alive=false;render?.cancel();textLayer?.cancel();};
 },[source,token,scale,page,pixelBudget]);
 const point=(e:PointerEvent<HTMLDivElement>)=>{const r=e.currentTarget.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))];};
 const rectangle=(a:number[],b:number[])=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1])];
 const resultNow=result?.token===token?result:undefined;
 return <div className="pdf-crop-window" style={{width:w*bounds.w,height:h*bounds.h}} data-pdf-sheet={page}
  data-pdf-ready={!!resultNow&&!resultNow.error||undefined} data-cropped={bounds!==pdfUncropped?'true':'false'}>
  {!resultNow&&<span className="pdf-sheet-status" role="status">正在绘制第 {page} 页…</span>}
  {resultNow?.error&&<p className="pdf-sheet-status error" role="alert">{resultNow.error}</p>}
  <div className="pdf-page" data-pdf-page={page} style={{position:'absolute',margin:0,left:-w*bounds.x,top:-h*bounds.y,width:w,height:h}}>
   <canvas ref={canvas} style={{width:w,height:h}}/><div ref={layer} className="textLayer"/>
   {notes.filter(n=>n.page===page&&(n.kind==='region'||n.anchor.rects)).flatMap(n=>(n.anchor.rects||[n.anchor.rect]).flatMap((r,i)=>!r?[]:[<button key={n.id+i} title={n.note||n.quote} aria-label={'查看注释：'+(n.note||n.quote)} className="pdf-mark" style={{left:r[0]*100+'%',top:r[1]*100+'%',width:r[2]*100+'%',height:r[3]*100+'%'}} onClick={()=>notify(n.note||n.quote)}/>]))}
   {region&&resultNow&&!resultNow.error&&<div className="region-layer" onPointerDown={e=>{origin.current=point(e);e.currentTarget.setPointerCapture(e.pointerId);e.preventDefault();}} onPointerMove={e=>{if(origin.current)setDrag(rectangle(origin.current,point(e)));}} onPointerCancel={()=>{origin.current=null;setDrag(null);}} onPointerUp={e=>{if(origin.current){const r=rectangle(origin.current,point(e));origin.current=null;setDrag(null);if(r[2]>.01&&r[3]>.005)onRegion(r,page);}}}>{drag&&<div className="region-box" style={{left:drag[0]*100+'%',top:drag[1]*100+'%',width:drag[2]*100+'%',height:drag[3]*100+'%'}}/>}</div>}
  </div>
 </div>;
}
