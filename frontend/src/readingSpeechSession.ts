import type {ReadingRole,VoiceRender} from './readingVoices';

export type ReadingSpeechPhase='idle'|'playing'|'paused'|'advancing';
export type ReadingSpeechState={phase:ReadingSpeechPhase;message:string;sentence?:number;sentences?:number;focus?:SpeechFocus};
export type ReadingSpeechPage={key:string;hasNext:boolean;read:()=>string;empty?:string};
export type SpeakReadingChunk=(text:string,rate:number,signal:AbortSignal,language:'zh'|'en',render?:VoiceRender)=>Promise<void>;
export const readingSpeechRates=[.75,1,1.15,1.25,1.5,1.75,2] as const;
export const speechRate=(value:number)=>Number.isFinite(value)?Math.min(2,Math.max(.75,value)):1;
export const speechLanguage=(text:string):'zh'|'en'=>/\p{Script=Han}/u.test(text)?'zh':'en';

type SpeechSlice={text:string;start:number;end:number};
export type SpeechFocus={key:string;start:number;end:number};

function splitSpeechOffsets(text:string,base=0):SpeechSlice[]{
 const chunks:SpeechSlice[]=[];
 const append=(begin:number,stop:number)=>{
  while(begin<stop&&/\s/u.test(text[begin]))begin++;
  while(stop>begin&&/\s/u.test(text[stop-1]))stop--;
  while(stop-begin>180){
   let end=begin+180;
   if(/[\uD800-\uDBFF]/.test(text[end-1]))end--;
   const prefix=text.slice(begin,end),space=Math.max(prefix.lastIndexOf(' '),prefix.lastIndexOf('，'),prefix.lastIndexOf('、'));
   if(space>=96)end=begin+space+1;
   let right=end;while(right>begin&&/\s/u.test(text[right-1]))right--;
   chunks.push({text:text.slice(begin,right),start:base+begin,end:base+right});
   begin=end;while(begin<stop&&/\s/u.test(text[begin]))begin++;
  }
  if(begin<stop)chunks.push({text:text.slice(begin,stop),start:base+begin,end:base+stop});
 };
 for(const match of text.matchAll(/[^。！？!?；;\r\n]+[。！？!?；;]*|[。！？!?；;]+/gu)){
  const start=match.index??0,raw=match[0];let cursor=start;
  // A decimal point inside a number does not end a spoken sentence.
  for(const end of raw.matchAll(/\.(?=[ \t]|$)/gu)){
   const boundary=start+(end.index??0)+1;append(cursor,boundary);cursor=boundary;
  }
  append(cursor,start+raw.length);
 }
 return chunks;
}

export function splitForSpeech(text:string):string[]{
 return splitSpeechOffsets(text).map(chunk=>chunk.text);
}

export function splitReadingRoles(text:string,withDialogue:boolean):(SpeechSlice&{role:ReadingRole})[]{
 const chunks:(SpeechSlice&{role:ReadingRole})[]=[];
 const add=(start:number,end:number,role:ReadingRole)=>{for(const clause of splitSpeechOffsets(text.slice(start,end),start))chunks.push({...clause,role});};
 let start=0;
 if(withDialogue)for(const match of text.matchAll(/“([^”\n]+)”|「([^」\n]+)」|『([^』\n]+)』/gu)){
  const content=match[1]??match[2]??match[3],index=match.index??0;
  const nearby=text.slice(Math.max(start,index-16),index);
  if(!/[。！？!?]/u.test(content)&&!/(?:说|问|答|喊|道|讲|回应|提醒|低语)(?:了句)?[：:]\s*$/u.test(nearby))continue;
  add(start,index,'narration');add(index+1,index+1+content.length,'dialogue');start=index+match[0].length;
 }
 add(start,text.length,'narration');return chunks;
}

type Options={speak:SpeakReadingChunk;next:()=>void|Promise<void>;change:(value:ReadingSpeechState)=>void;timeout?:number};
export function createReadingSpeech(options:Options){
 let phase:ReadingSpeechPhase='idle',page:ReadingSpeechPage|undefined,key='';
 let chunks:ReturnType<typeof splitReadingRoles>=[],index=0,continuous=false,dialogue=false,rate=1,language:'zh'|'en'='zh';
 let run=0,awaiting=false,fromBook=false,utterance:AbortController|undefined,timer:ReturnType<typeof setTimeout>|undefined;
 const report=(next:ReadingSpeechPhase,message='')=>{
  phase=next;
  const active=fromBook&&(next==='playing'||next==='paused')?chunks[index]:undefined;
  options.change({phase,message,...(chunks.length&&next!=='idle'?{sentence:Math.min(index+1,chunks.length),sentences:chunks.length}:{}),
   ...(active?{focus:{key,start:active.start,end:active.end}}:{})});
 };
 const cancel=()=>{
  run++;utterance?.abort();utterance=undefined;clearTimeout(timer);timer=undefined;
 };
 const clear=()=>{cancel();awaiting=false;chunks=[];index=0;};
 const finish=(message='')=>{clear();report('idle',message);};
 const prepare=(override?:string,offset=0)=>{
  const text=override??page?.read()??'';
  chunks=splitReadingRoles(text,dialogue);fromBook=override===undefined;
  index=chunks.findIndex(chunk=>chunk.end>offset);language=speechLanguage(text);
  key=page?.key??'';
  if(index>=0)return true;
  finish(page?.empty??'这一屏没有可朗读的文字。扫描件可先做文字识别。');return false;
 };
 const speak=()=>{
  if(phase!=='playing')return;
  if(index>=chunks.length){
   if(!continuous){finish('本屏朗读结束。');return;}
   if(!page?.hasNext){finish('已朗读到本书末尾。');return;}
   const prior=++run;awaiting=true;report('advancing','正在翻到下一屏…');
   timer=setTimeout(()=>{if(prior===run&&awaiting)finish('未能打开下一屏，可以手动翻页后继续。');},options.timeout??8000);
   try{void Promise.resolve(options.next()).catch(()=>{if(prior===run&&awaiting)finish('未能打开下一屏，可以手动翻页后继续。');});}
   catch{finish('未能打开下一屏，可以手动翻页后继续。');}
   return;
  }
  const current=++run,controller=new AbortController();utterance=controller;
  report('playing');
  const error=(reason:unknown)=>{
   if(current===run&&!controller.signal.aborted)finish(reason instanceof Error?reason.message:'系统暂时无法播放本地语音。');
  };
  try{void options.speak(chunks[index].text,rate,controller.signal,language,{role:chunks[index].role}).then(()=>{
   if(current!==run||controller.signal.aborted)return;
   utterance=undefined;index++;speak();
  },error);}
  catch(reason){error(reason);}
 };
 return {
  update(value:ReadingSpeechPage){
   page=value;
   if(value.key===key||phase==='idle')return;
   const paused=phase==='paused',auto=awaiting;
   clear();key=value.key;
   if(auto&&!paused){if(prepare()){report('playing');speak();}}
   else report('paused','页面已切换，继续后从当前屏开始。');
  },
  start(continuePages:boolean,speed:number,selected?:string,withDialogue=false,offset=0){
   clear();continuous=continuePages&&!selected;dialogue=withDialogue;rate=speechRate(speed);
   if(prepare(selected,offset)){report('playing');speak();}
  },
  pause(){
   if(phase==='advancing'){report('paused','已暂停。');return;}
   if(phase!=='playing')return;
   cancel();report('paused');
  },
  resume(){
   if(phase!=='paused')return;
   if(awaiting){report('advancing','正在翻到下一屏…');return;}
   if(chunks.length===0&&!prepare())return;
   report('playing');speak();
  },
  setRate(value:number){
   const next=speechRate(value);if(next===rate)return;
   rate=next;
   if(phase==='playing'){cancel();speak();}
  },
  stop:()=>finish(),
  dispose(){clear();phase='idle';},
 };
}
