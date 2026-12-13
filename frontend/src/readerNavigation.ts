export type TapInput={x:number;width:number;elapsed:number;distance:number;selected:boolean;interactive:boolean;blocked:boolean};
type NoteLocation={kind:string;page:number;anchor:{section?:number;mode?:string;scroll?:number;offset?:number;textOffset?:number;cfi?:string;rects?:number[][]}};
export function noteReadingTarget(note:NoteLocation,format:string){
 const anchor=note.anchor;
 const mode=anchor.cfi?'epub':note.kind==='region'||anchor.rects?'original':note.kind==='bookmark'&&anchor.mode&&['original','text','epub'].includes(anchor.mode)?anchor.mode:(note.kind==='bookmark'||note.kind==='book')&&format==='pdf'?'original':'text';
 return {section:anchor.section??Math.max(0,note.page-1),mode,scroll:anchor.scroll,paragraph:anchor.offset,cfi:anchor.cfi,...(anchor.textOffset!==undefined?{textOffset:anchor.textOffset}:{})};
}
export function createNavigationQueue<T>(execute:(target:T)=>Promise<void>){
 let enabled=false,disposed=false,running=false;
 let pending:{target:T}|null=null;
 let active:Promise<void>|null=null;
 const drain=():Promise<void>=>{
  if(active)return active;
  if(!enabled||disposed||!pending)return Promise.resolve();
  running=true;
  active=(async()=>{
   try{while(enabled&&!disposed&&pending){const next=pending;pending=null;await execute(next.target);}}
   catch(error){if(!disposed)throw error;}
   finally{running=false;active=null;}
  })();
  return active;
 };
 return {
  submit(target:T,replace=true){if(disposed||!replace&&(running||pending))return Promise.resolve();pending={target};return drain();},
  ready(){enabled=true;return drain();},
  dispose(){disposed=true;enabled=false;pending=null;},
 };
}
export type TapAction='previous'|'next'|'controls'|null;
export function readerChromeState(state:{mobile:boolean;immersive:boolean;maximized?:boolean;visible:boolean;busy:boolean}){
 const focusMode=state.immersive||!state.mobile&&!!state.maximized;
 return{focusMode,shown:!focusMode||state.visible||state.busy};
}
export function pageJumpTarget(value:string,total:number){
 const digits=value.normalize('NFKC').trim();
 if(!/^[0-9]+$/.test(digits))return null;
 const page=Number(digits);
 return Number.isSafeInteger(page)&&page>=1&&page<=total?page-1:null;
}
export type ReadingGesture={action:Exclude<TapAction,null>;source:'tap'|'swipe'};
export function readingSwipeAllowed(state:{enabled?:boolean;pdfPanning?:boolean;viewportScale?:number}){
 return state.enabled!==false&&!state.pdfPanning&&(state.viewportScale||1)<=1.05;
}
// React delegates touchmove passively. Embedded browsers need a cancellable
// native listener so a deliberate horizontal swipe stays with the reader.
export function bindReadingTouch(target:EventTarget,handlers:{start:(e:TouchEvent)=>void;move:(e:TouchEvent)=>boolean;end:(e:TouchEvent)=>void;cancel:(e:TouchEvent)=>void}){
 const start=(e:Event)=>handlers.start(e as TouchEvent),end=(e:Event)=>handlers.end(e as TouchEvent),cancel=(e:Event)=>handlers.cancel(e as TouchEvent);
 const move=(e:Event)=>{if(handlers.move(e as TouchEvent)&&e.cancelable)e.preventDefault();};
 target.addEventListener('touchstart',start,{capture:true,passive:true});target.addEventListener('touchmove',move,{capture:true,passive:false});target.addEventListener('touchend',end,{capture:true,passive:true});target.addEventListener('touchcancel',cancel,{capture:true,passive:true});
 return()=>{target.removeEventListener('touchstart',start,{capture:true});target.removeEventListener('touchmove',move,{capture:true});target.removeEventListener('touchend',end,{capture:true});target.removeEventListener('touchcancel',cancel,{capture:true});};
}
export type PointerSample={id:number;x:number;y:number;at:number;touch:boolean;button?:number;selected?:boolean;interactive?:boolean};
export function swipeAction(input:{dx:number;dy:number;width:number;elapsed:number;selected:boolean;interactive:boolean;blocked:boolean}):'previous'|'next'|null{
 if(input.blocked||input.selected||input.interactive||input.width<=0||input.elapsed>900||input.elapsed<0||Math.abs(input.dx)<Math.max(48,Math.min(96,input.width*.15))||Math.abs(input.dx)<Math.abs(input.dy)*1.6)return null;
 return input.dx<0?'next':'previous';
}
export function createReadingGesture(){
 let press:(PointerSample&{distance:number;vertical:boolean})|null=null;
 const touches=new Set<number>();
 return{
  start(point:PointerSample){
   if(point.touch)touches.add(point.id);
   if(touches.size>1){press=null;return;}
   if(!point.touch&&(point.button??0)!==0)return;
   press={...point,distance:0,vertical:false};
  },
  move(point:PointerSample,context?:{blocked:boolean;width:number}){
   if(!press||press.id!==point.id)return false;
   const dx=Math.abs(point.x-press.x),dy=Math.abs(point.y-press.y);
   press.distance=Math.max(press.distance,Math.hypot(dx,dy));
   if(dy>14&&dy>dx*1.2)press.vertical=true;
   return !!context&&!context.blocked&&context.width>0&&press.touch&&!press.vertical&&touches.size===1&&!press.selected&&!point.selected&&!press.interactive&&!point.interactive&&point.at-press.at>=0&&point.at-press.at<=900&&dx>=16&&dx>dy*1.6;
  },
  cancel(id:number){touches.delete(id);press=null;},
  end(point:PointerSample,context:{left:number;width:number;blocked:boolean}):ReadingGesture|null{
   touches.delete(point.id);const start=press;if(!start||start.id!==point.id)return null;press=null;
   const elapsed=point.at-start.at,dx=point.x-start.x,dy=point.y-start.y;
   const selected=!!(point.selected||start.selected),interactive=!!(point.interactive||start.interactive);
   if(start.touch&&!start.vertical){const action=swipeAction({dx,dy,width:context.width,elapsed,selected,interactive,blocked:context.blocked});if(action)return{action,source:'swipe'};}
   const action=tapAction({x:point.x-context.left,width:context.width,elapsed,distance:Math.max(start.distance,Math.hypot(dx,dy)),selected,interactive,blocked:context.blocked});
   return action?{action,source:'tap'}:null;
  },
 };
}
type InputSource='pointer'|'touch';
type GestureContext={left:number;width:number;blocked:boolean};
// Some embedded browsers send Touch Events without Pointer Events. Prefer the
// touch stream when both arrive, then consume its synthetic compatibility click.
export function createReadingInput(){
 let tracker=createReadingGesture(),owner:InputSource|null=null;
 const ids=new Set<number>();let start:PointerSample|null=null,distance=0,blockedClick=false;
 let lastTouch=-Infinity,lastEnd=-Infinity,lastKind:'gesture'|'click'|null=null;
 const move=(point:PointerSample)=>{if(start)distance=Math.max(distance,Math.hypot(point.x-start.x,point.y-start.y));};
 return{
  start(source:InputSource,point:PointerSample){
   if(source==='pointer'&&(owner==='touch'||point.touch&&point.at-lastTouch<1000))return;
   if(!owner||source==='touch'&&owner!=='touch'){tracker=createReadingGesture();owner=source;ids.clear();start=point;distance=0;blockedClick=false;lastKind=null;}
   if(owner!==source)return;
   if(source==='touch')lastTouch=point.at;
   ids.add(point.id);if(ids.size>1)blockedClick=true;tracker.start(point);
  },
  move(source:InputSource,point:PointerSample,context?:GestureContext){if(owner!==source)return false;move(point);return tracker.move(point,context);},
  cancel(source:InputSource,id:number){if(owner!==source)return;tracker.cancel(id);ids.delete(id);if(!ids.size)owner=null;},
  end(source:InputSource,point:PointerSample,context:GestureContext):ReadingGesture|null{
   if(owner!==source)return null;
   move(point);const result=tracker.end(point,context);ids.delete(point.id);
   lastEnd=point.at;lastKind='gesture';if(source==='touch')lastTouch=point.at;
   if(!ids.size){owner=null;start=null;}
   return result;
  },
  click(point:PointerSample,context:GestureContext,assistive=false):ReadingGesture|null{
   if(point.selected||point.interactive||context.blocked||(point.button??0)!==0||lastKind==='gesture'&&point.at-lastEnd<1000)return null;
   if(start&&point.at-start.at<1500&&(blockedClick||distance>10||point.at-start.at>450))return null;
   const action=assistive?'controls':tapAction({x:point.x-context.left,width:context.width,elapsed:0,distance:0,selected:false,interactive:false,blocked:false});
   if(action!=='controls')return null;
   owner=null;ids.clear();start=null;lastKind='click';lastEnd=point.at;
   return{action:'controls',source:'tap'};
  },
 };
}
export function tapAction(input:TapInput):TapAction{
 if(input.blocked||input.selected||input.interactive||input.distance>10||input.elapsed>450||input.width<=0||input.x<0||input.x>input.width)return null;
 const edge=Math.min(96,Math.max(32,input.width*.15));
 return input.x<edge?'previous':input.x>input.width-edge?'next':'controls';
}
export type ScreenTurn={kind:'scroll';top:number}|{kind:'section';delta:number;bottom:boolean};
export function screenTurn(view:{top:number;height:number;viewport:number},direction:number):ScreenTurn{
 const maximum=Math.max(0,view.height-view.viewport);
 if(direction>0&&view.top>=maximum-3||direction<0&&view.top<=3)return {kind:'section',delta:direction,bottom:direction<0};
 return {kind:'scroll',top:Math.max(0,Math.min(maximum,view.top+direction*Math.max(1,Math.floor(view.viewport*.9))))};
}
export function readingShortcut(key:string,state:{shift?:boolean;editable?:boolean;modal?:boolean;modified?:boolean}={}):'previous'|'next'|'immersive'|'fullscreen'|null{
 if(state.editable||state.modal||state.modified)return null;
 if(key===' ')return state.shift?'previous':'next';
 if(state.shift)return null;
 if(['ArrowLeft','PageUp'].includes(key))return 'previous';
 if(['ArrowRight','PageDown'].includes(key))return 'next';
 if(key.toLowerCase()==='i')return 'immersive';
 if(key.toLowerCase()==='f')return 'fullscreen';
 return null;
}
