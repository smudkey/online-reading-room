type WakeLease={release:()=>Promise<unknown>};
type WakeDocument=EventTarget&{hidden:boolean};
const preferenceKey='nas-reader:keep-screen-on';
export const readingWakePreference=()=>{try{return localStorage.getItem(preferenceKey)==='on';}catch{return false;}};
export const saveReadingWake=(enabled:boolean)=>{try{localStorage.setItem(preferenceKey,enabled?'on':'off');}catch{/* storage can be disabled */}};

export function manageWakeLock(doc:WakeDocument,acquire:()=>Promise<WakeLease>,report=(active:boolean)=>{void active;}){
 let live=true,lease:WakeLease|undefined,pending=false,generation=0;
 const release=async(value:WakeLease)=>{try{await value.release();}catch{/* already released */}};
 const update=()=>{
  if(!live||doc.hidden){
   generation++;
   if(lease){void release(lease);lease=undefined;}
   if(live)report(false);
   return;
  }
  if(pending||lease)return;
  pending=true;const wanted=generation;
  void (async()=>{
   try{
    const value=await acquire();
    if(!live||doc.hidden||wanted!==generation)await release(value);
    else{lease=value;report(true);}
   }catch{if(live)report(false);}
   finally{pending=false;if(live&&!doc.hidden&&wanted!==generation)update();}
  })();
 };
 doc.addEventListener('visibilitychange',update);
 update();
 return()=>{live=false;doc.removeEventListener('visibilitychange',update);update();};
}

export type NativeKeepScreenOn=(enabled:boolean)=>Promise<unknown>;
type WakeHost={NasReaderWake?:{postMessage:(message:string)=>void};webkit?:{messageHandlers?:{NasReaderWake?:{postMessage:(enabled:boolean)=>void}}}};
export function embeddedWakeControl():NativeKeepScreenOn|undefined{
 const host=window as Window&WakeHost;
 const android=host.NasReaderWake,ios=host.webkit?.messageHandlers?.NasReaderWake;
 if(android?.postMessage)return async value=>android.postMessage(value?'on':'off');
 if(ios?.postMessage)return async value=>ios.postMessage(value);
}
