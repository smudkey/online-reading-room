import {useEffect,useRef,useState} from 'react';
import {createReadingSpeech,readingSpeechRates,speechRate,type ReadingSpeechState,type SpeakReadingChunk} from './readingSpeechSession';
import {availableVoiceProfiles,chooseReadingVoice,readingVoiceSample,readingVoiceUnavailable,readVoiceSettings,styledSpeech,voiceDirection,voiceDefaults,type ListReadingVoices,type ReadingRole,type VoiceProfile,type VoiceSettings} from './readingVoices';

const preferencesKey='nas-reader:audio-rate',voiceKey='nas-reader:audio-voices',followKey='nas-reader:audio-follow';
const noVoice=(language:'zh'|'en')=>language==='zh'?'找不到本地中文语音，请在系统中安装中文语音后重试。':'找不到本地英文语音，请在系统中安装英文语音后重试。';
const aborted=()=>new DOMException('已停止朗读。','AbortError');
const webVoices=()=>window.speechSynthesis?.getVoices().filter(item=>item.localService)??[];
const listWebVoices=()=>Promise.resolve(availableVoiceProfiles(webVoices().map(voice=>({id:voice.voiceURI||voice.name,name:voice.name,lang:voice.lang}))));

export const speakWithWebVoice:SpeakReadingChunk=(text,rate,signal,language,render)=>new Promise((resolve,reject)=>{
 const synth=window.speechSynthesis;
 if(!synth||typeof window.SpeechSynthesisUtterance!=='function'){reject(new Error('当前浏览器不支持朗读，可以换用支持语音合成的浏览器。'));return;}
 if(signal.aborted){reject(aborted());return;}
 const voices=webVoices();
 const preferred=chooseReadingVoice(availableVoiceProfiles(voices.map(item=>({id:item.voiceURI||item.name,name:item.name,lang:item.lang}))),language,render?.voiceId);
 const voice=preferred&&voices.find(item=>(item.voiceURI||item.name)===preferred.id);
 if(!voice){reject(new Error(render?.voiceId?readingVoiceUnavailable:noVoice(language)));return;}
 const utterance=new SpeechSynthesisUtterance(text);utterance.voice=voice;utterance.lang=voice.lang;utterance.rate=rate;utterance.pitch=render?.pitch??1;
 const settled=()=>signal.removeEventListener('abort',cancel);
 const cancel=()=>{settled();synth.cancel();reject(aborted());};
 signal.addEventListener('abort',cancel,{once:true});
 utterance.onend=()=>{settled();resolve();};
 utterance.onerror=()=>{settled();reject(new Error('系统未能播放本地语音，请检查语音设置后重试。'));};
 try{synth.speak(utterance);}catch(error){settled();reject(error);}
});

export function useReaderSpeech(next:()=>void|Promise<void>,visible:boolean,native?:SpeakReadingChunk,listNative?:ListReadingVoices){
 const [state,setState]=useState<ReadingSpeechState>({phase:'idle',message:''});
 const [rate,setRatePreference]=useState(()=>{
  try {const value=Number(localStorage.getItem(preferencesKey)||'1');return readingSpeechRates.find(item=>item===value)??1;}
  catch{return 1;}
 });
 const [settings,setSettings]=useState<VoiceSettings>(()=>{
  try{return readVoiceSettings(JSON.parse(localStorage.getItem(voiceKey)||'null'));}catch{return voiceDefaults;}
 });
 const [catalog,setCatalog]=useState<{voices:VoiceProfile[];loading:boolean;message?:string}>({voices:[],loading:false});
 const [refreshVersion,setRefreshVersion]=useState(0);
 const [continuous,setContinuous]=useState(false);
 const [follow,setFollowPreference]=useState(()=>{try{return localStorage.getItem(followKey)!=='off';}catch{return true;}});
 const setFollow=(enabled:boolean)=>{setFollowPreference(enabled);try{localStorage.setItem(followKey,enabled?'on':'off');}catch{/* Private mode. */}};
 const [preview,setPreview]=useState<{role?:ReadingRole;message:string}>({message:''});
 const previewTask=useRef<AbortController|null>(null);
 const engine=useRef<SpeakReadingChunk>(speakWithWebVoice);
 engine.current=native??speakWithWebVoice;
 const voiceSettings=useRef(settings);voiceSettings.current=settings;
 const play=useRef<SpeakReadingChunk>(speakWithWebVoice);
 play.current=(text,rate,signal,language,render)=>{
  const voice=voiceSettings.current,role=render?.role??'narration';
  const delivery=styledSpeech(text,rate,voice.style,role);
  return engine.current(text,delivery.rate,signal,language,{role,pitch:delivery.pitch,voiceId:voiceDirection(voice,role)});
 };
 const advance=useRef(next);advance.current=next;
 const control=useRef<ReturnType<typeof createReadingSpeech>|null>(null);
 control.current??=createReadingSpeech({speak:(...args)=>play.current(...args),next:()=>advance.current(),change:setState});
 const player=control.current;
 const abortPreview=()=>{previewTask.current?.abort();previewTask.current=null;};
 useEffect(()=>{
  if(engine.current===speakWithWebVoice){
   try{window.speechSynthesis?.getVoices();}catch{/* No engine in this WebView. */}
  }
  const visibility=()=>{if(document.hidden){abortPreview();setPreview({message:''});player.pause();}};
  document.addEventListener('visibilitychange',visibility);
  return()=>{document.removeEventListener('visibilitychange',visibility);abortPreview();player.dispose();};
 },[player]);
 useEffect(()=>{
  if(!visible){abortPreview();setPreview({message:''});return;}
  let active=true;
  const list=listNative??(engine.current===speakWithWebVoice?listWebVoices:undefined);
  if(!list){setCatalog({voices:[],loading:false,message:'当前设备只提供默认音色。'});return;}
  const load=()=>{void list().then(voices=>{if(active)setCatalog({voices:availableVoiceProfiles(voices),loading:false});})
   .catch(error=>{if(active)setCatalog({voices:[],loading:false,message:error instanceof Error?error.message:'暂时无法读取系统音色。'});});};
  setCatalog(previous=>({...previous,loading:true,message:undefined}));
  load();
  const synth=list===listWebVoices?window.speechSynthesis:undefined;
  synth?.addEventListener?.('voiceschanged',load);
  return()=>{active=false;synth?.removeEventListener?.('voiceschanged',load);};
 },[visible,refreshVersion,listNative]);
 const saveVoice=(patch:Partial<VoiceSettings>)=>{
  abortPreview();setPreview({message:''});
  const next=readVoiceSettings({...voiceSettings.current,...patch});
  voiceSettings.current=next;setSettings(next);
  try{localStorage.setItem(voiceKey,JSON.stringify(next));}catch{/* Private mode. */}
 };
 const playPreview=(role:ReadingRole)=>{
  const sameRole=preview.role===role;
  abortPreview();
  if(sameRole){setPreview({message:''});return;}
  const selected=catalog.voices.find(item=>item.id===voiceDirection(voiceSettings.current,role));
  const language=selected&&/^en/i.test(selected.lang)?'en':!selected&&!catalog.voices.some(item=>/^(zh|yue)/i.test(item.lang))
   &&catalog.voices.some(item=>/^en/i.test(item.lang))?'en':'zh';
  const task=new AbortController();previewTask.current=task;setPreview({role,message:''});
  void (async()=>{
   for(const sentence of readingVoiceSample(language,role)){
    if(task.signal.aborted)return;
    await play.current(sentence,rate,task.signal,language,{role});
   }
  })().then(()=>{if(previewTask.current===task){previewTask.current=null;setPreview({message:'试听结束。'});}})
   .catch(error=>{if(previewTask.current===task){previewTask.current=null;setPreview({message:error instanceof Error?error.message:'暂时无法试听。'});}});
 };
 const setRate=(value:number)=>{
  const next=readingSpeechRates.find(rate=>rate===speechRate(value))??1;
  setRatePreference(next);player.setRate(next);
  try{localStorage.setItem(preferencesKey,String(next));}catch{/* Preferences may be unavailable in private mode. */}
 };
 return {...state,rate,continuous,follow,setFollow,setRate,setContinuous,update:player.update,start:(selected?:string,offset=0)=>{
  abortPreview();setPreview({message:''});player.start(continuous,rate,selected,!!voiceSettings.current.dialogue,offset);
 },pause:player.pause,resume:player.resume,stop:player.stop,
 settings,catalog,saveVoice,preview,playPreview,refreshVoices:()=>setRefreshVersion(value=>value+1)};
}
