import {useSitePreferences} from './sitePreferences';
import {useDeferredValue,useEffect,useLayoutEffect,useMemo,useRef,useState,lazy,Suspense,type PointerEvent as ReactPointerEvent,type MouseEvent as ReactMouseEvent,type CSSProperties} from 'react';
import {ArrowLeft,Bookmark,RotateCcw,List,Volume2,NotebookPen,Settings,ChevronLeft,ChevronRight,ScanLine,X,Maximize2,Minimize2,Focus,PanelTop,BookOpen,Check,Image,Sun,Highlighter,MessageSquare,Copy} from 'lucide-react';
import {api as onlineApi,askConfirm,go,notify,run,type Book,type Note,type Content,type Preferences,type Job} from './api';
import {IconButton,Dialog,Loading} from './components';
import {bindReadingTouch,createReadingInput,readingShortcut,noteReadingTarget,readerChromeState,readingSwipeAllowed,type ReadingGesture} from './readerNavigation';
import {readingPaperWidth,textSize,TEXT_SIZE_MIN,TEXT_SIZE_MAX,TEXT_SIZE_DEFAULT,TEXT_WIDTH_DEFAULT} from './readerZoom';
import {createPreferenceQueue} from './preferenceQueue';
import {observeReaderInsets,observeReaderKeyboard} from './readerInsets';
import {textIndexSource,type TextIndexStore} from './textIndexProfile';
import ReaderPageJump from './ReaderPageJump';
import ReaderTrialDialog from './ReaderTrialDialog';
import ShelfReadingFinish,{type ShelfReading} from './ShelfReadingFinish';
import {pdfEndVisible} from './readingHistory';
import TextPages,{type TextAnchor,type TextLocation,type TextPagesHandle} from './TextPages';
import {buildTextStructure,type TextOutlineItem} from './textStructure';
import ReaderNavigator,{type ReaderNavTab} from './ReaderNavigator';
import {findReaderMatches,type TextMatch,type EpubMatch} from './readerSearch';
import {wideReadingWidth} from './readerSpread';
import {pdfCanSpread,pdfPageWindow,type PdfPageWindow,type PdfSpread} from './pdfLayout';
import {pdfReflowFigures,type PdfFigureMeta,type PdfReflowFigure} from './pdfReflowFigures';
import {useReaderSpeech} from './readerSpeech';
import type {SpeakReadingChunk} from './readingSpeechSession';
import type {ListReadingVoices} from './readingVoices';
import ReaderSpeechPanel from './ReaderSpeechPanel';
import SpeechFocusHighlight from './SpeechFocusHighlight';
import {captureSpeechSurface,type SpeechSurface} from './readerSpeechText';
import type {EpubHandle} from './EpubPage';
import {epubColumns as chooseEpubColumns,epubPaperWidth as chooseEpubWidth,type EpubLayout,type EpubSpread,type EpubWidth} from './epubAppearance';
import {embeddedWakeControl,manageWakeLock,readingWakePreference,saveReadingWake,type NativeKeepScreenOn} from './readerWake';
import {capturePassage,copyPassage,observePassageSelection,passageKey,type PassageSelection} from './readerSelection';
import {readerSectionCount,startWithSourceSummary} from './readerStartup';
import './reader.css';

const loadPdfPage=()=>import('./PdfPage'),loadEpubPage=()=>import('./EpubPage');
const PdfPage=lazy(loadPdfPage);
const EpubPage=lazy(loadEpubPage);
function EpubSpreadControl({value,showingDouble,onChange}:{value:EpubSpread;showingDouble:boolean;onChange:(spread:EpubSpread)=>void}){
 const {t}=useSitePreferences();
 return <select className="epub-spread-select" aria-label={t("EPUB 翻页版式")} value={value}
  title={showingDouble?t("当前双页"):t("当前单页")} onChange={event=>onChange(event.target.value as EpubSpread)}>
  <option value="auto">{t("自动 · ")+(showingDouble?t("双页"):t("单页"))}</option><option value="single">{t("单页")}</option><option value="double">{t("双页")}</option>
 </select>;
}
const defaults:Preferences={fontSize:20,lineHeight:1.9,margin:36,theme:'light',font:'serif',idle:5,tapToTurn:true,swipeToTurn:true,textWidth:TEXT_WIDTH_DEFAULT,textWidthMode:'auto',readingColumns:1,pdfFit:'auto',pdfCrop:false,pdfSpread:'auto',pdfTextSpread:'auto',epubTypography:'publisher',epubSpread:'auto',epubWidth:'auto'};
const mobileReaderQuery='(max-width:760px), (pointer:coarse)';
const mobileImmersiveKey='nas-reader:mobile-immersive';
type SelectionData={quote:string;anchor:any};
type HighlightSelection=PassageSelection&{key:string;status:'saving'|'saved'|'error'};
type NoteEditor=SelectionData&{kind:string;editId?:string;draft?:string;intent?:'remark'|'note'};
type SearchHome={mode:string;section:number;anchor:TextAnchor;scroll:number;cfi:string};
type Restore={top?:number;bottom?:boolean;ratio?:number;paragraph?:number};
type LocalOcr=(range:{start:number;end:number;onProgress:(message:string)=>void})=>Promise<Content>;

export default function Reader({book,versionId,onExit,onChange,shelfReading,transport,localFile,localOcr,requestBackgroundOcr,offlineKey,setNativeFullscreen,setNativeKeepScreenOn,speakNativeChunk,listNativeVoices,textIndex,registerExitSave,administrative=false,exitLabel}:{administrative?:boolean;book:Book;versionId:string;onExit:()=>void;onChange:()=>void;shelfReading?:ShelfReading;transport?:typeof onlineApi;localFile?:string;localOcr?:LocalOcr;requestBackgroundOcr?:(page:number)=>void;offlineKey?:string;setNativeFullscreen?:(fullscreen:boolean)=>Promise<unknown>;setNativeKeepScreenOn?:NativeKeepScreenOn;speakNativeChunk?:SpeakReadingChunk;listNativeVoices?:ListReadingVoices;registerExitSave?:(save:()=>Promise<unknown>)=>()=>void;textIndex?:Omit<TextIndexStore,'source'>;exitLabel?:string}){
 const {t}=useSitePreferences();
 const api=transport||onlineApi,offline=!!transport;
 const savedLabel=offline?'已保存到本机':'已保存到账号';
 const [content,setContent]=useState<Content>();
 const lifetime=useRef<AbortController|null>(null);
 const bodyRequest=useRef<Promise<Content>|null>(null);
 const [bodyLoading,setBodyLoading]=useState(false),[bodyError,setBodyError]=useState('');
 const [trialDialog,setTrialDialog]=useState(false);
 const trialEndSeen=useRef('');
 const [figureData,setFigureData]=useState<{key:string;items:PdfReflowFigure[]}>();
 const [figurePreview,setFigurePreview]=useState<PdfReflowFigure>();
 const [figureZoom,setFigureZoom]=useState(1);
 const awaitingText=useRef<number|null>(null);
 const [section,setSection]=useState(0);
 const [mode,setMode]=useState('original');
 const [panel,setPanel]=useState('');
 const [navTab,setNavTab]=useState<ReaderNavTab>('toc');
 const [stageWidth,setStageWidth]=useState(0);
 const speech=useReaderSpeech(()=>advanceSpokenPage(),panel==='listen',speakNativeChunk,listNativeVoices);
 const [notes,setNotes]=useState<Note[]>([]);
 const [prefs,setPrefs]=useState<Preferences>(defaults);
 const [selection,setSelection]=useState<HighlightSelection|null>(null);
 const [editor,setEditor]=useState<NoteEditor|null>(null);
 const [editorSaving,setEditorSaving]=useState(false);
 const editorRequest=useRef(false);
 const noteStore=useRef<Note[]>([]);
 const marking=useRef(new Map<string,Promise<Note>>());
 const readPassage=useRef<()=>void>(()=>{});
 const [epubTarget,setEpubTarget]=useState('');
 const [epubFraction,setEpubFraction]=useState(0);
 const [epubAtEnd,setEpubAtEnd]=useState(false);
 const [epubScreen,setEpubScreen]=useState('');
 const [epubLayout,setEpubLayout]=useState<EpubLayout>('reflow'),[epubShowingSpread,setEpubShowingSpread]=useState(false);
 const [renderedPdf,setRenderedPdf]=useState<(PdfPageWindow&{section:number;zoom:number})|null>(null);
 const [pdfVisible,setPdfVisible]=useState<(PdfPageWindow&{section:number})|null>(null);
 const [pdfBottomVisible,setPdfBottomVisible]=useState(false);
 const [markedFinished,setMarkedFinished]=useState(false);
 const [epubToc,setEpubToc]=useState<{href?:string;label?:string}>();
 const [ocrDialog,setOcrDialog]=useState(false);
 const [ocrProgress,setOcrProgress]=useState('');
 const [ocrError,setOcrError]=useState('');
 const [ocrReady,setOcrReady]=useState<number|null>(null);
 const ocrRunning=useRef(false);
 const [region,setRegion]=useState(false);
 const [zoom,setZoom]=useState(1);
 const [originalPreview,setOriginalPreview]=useState<number|null>(null);
 const [previewZoom,setPreviewZoom]=useState(1);
 const [keepReadingAwake,setKeepReadingAwake]=useState(readingWakePreference);
 const [awake,setAwake]=useState(false);
 const [query,setQuery]=useState('');
 const [epubMatches,setEpubMatches]=useState<EpubMatch[]>([]);
 const [searching,setSearching]=useState(false),[searchError,setSearchError]=useState(false);
 const [searchHome,setSearchHome]=useState<SearchHome|null>(null);
 const [activeMatch,setActiveMatch]=useState(-1),[textHit,setTextHit]=useState<TextMatch>();
 const searchQuery=useDeferredValue(query.trim());
 const hasQuery=!!searchQuery;
 const [sync,setSync]=useState('');
 const [loaded,setLoaded]=useState(false);
 const nativeWake=useMemo(()=>setNativeKeepScreenOn??embeddedWakeControl(),[setNativeKeepScreenOn]);
 const wakeSupported=!!(nativeWake||navigator.wakeLock);
 useEffect(()=>{
  if(!loaded||!keepReadingAwake||!wakeSupported)return;
  return manageWakeLock(document,async()=>{
   if(nativeWake){await nativeWake(true);return {release:()=>nativeWake(false)};}
   return navigator.wakeLock.request('screen');
  },setAwake);
 },[loaded,keepReadingAwake,wakeSupported,nativeWake]);
 const toggleWake=()=>{
  const enabled=!keepReadingAwake;
  setKeepReadingAwake(enabled);saveReadingWake(enabled);
  if(!enabled)setAwake(false);
 };
 const [desktopImmersive,setDesktopImmersive]=useState(false);
 const [mobileImmersive,setMobileImmersive]=useState(()=>{try{return localStorage.getItem(mobileImmersiveKey)!=='off';}catch{return true;}});
 const [mobile,setMobile]=useState(()=>matchMedia(mobileReaderQuery).matches);
 const [chromeVisible,setChromeVisible]=useState(false);
 const [pageEditing,setPageEditing]=useState(false);
 const [layoutPercent,setLayoutPercent]=useState(0);
 const immersive=mobile?mobileImmersive:desktopImmersive;
 const [maximized,setMaximized]=useState(false);
 const systemFullscreen=maximized||(mobile&&immersive);
 useEffect(()=>{
  if(setNativeFullscreen){void setNativeFullscreen(systemFullscreen).catch(()=>{});return;}
 },[setNativeFullscreen,systemFullscreen]);
 useEffect(()=>()=>{if(setNativeFullscreen)void setNativeFullscreen(false).catch(()=>{});
 },[setNativeFullscreen]);
 const [textLocation,setTextLocation]=useState<TextLocation>({anchor:{section:0,paragraph:0,offset:0},page:0,pages:1,fraction:0});
 const [textOutline,setTextOutline]=useState<TextOutlineItem[]>([]);
 const viewport=useRef<HTMLElement>(null);
 const speechSurface=useRef<SpeechSurface|null>(null);
 const readerRoot=useRef<HTMLDivElement>(null);
 const epub=useRef<EpubHandle>(null);
 const epubCfi=useRef('');
 const epubSection=useRef<number|null>(null);
 const lastActivity=useRef(Date.now());
 const pendingStart=useRef(Date.now());
 const initialized=useRef(false);
 const current=useRef<any>({});
 const actions=useRef<any>({});
 const restore=useRef<Restore|null>(null);
 const progressTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const completionSaving=useRef(false);
 const preferencesSave=useRef<ReturnType<typeof createPreferenceQueue<Preferences>>|null>(null);
 if(!preferencesSave.current)preferencesSave.current=createPreferenceQueue<Preferences>(patch=>api('/preferences','PATCH',patch),error=>notify(error instanceof Error?error.message:'阅读设置暂未保存，请检查网络后重试。'));
 const gesture=useRef(createReadingInput());
 const keyboardFocus=useRef(false);
 const readingPointer=useRef(false);
 const textPages=useRef<TextPagesHandle>(null);
 const textTarget=useRef<TextAnchor>({section:0,paragraph:0,offset:0});
 const selected=content?.sections[section];
 const isPdf=content?.version.format==='pdf';
 const pdfOriginal=!!isPdf&&mode==='original';
 const count=(pdfOriginal?content?.version.pages:0)||(content?readerSectionCount(content):0)||1;
 const pdfSpread=prefs.pdfSpread??'auto',pdfTextSpread=prefs.pdfTextSpread??'auto';
 const canPdfSpread=pdfOriginal&&pdfCanSpread({width:stageWidth,mobile,zoom,mode:pdfSpread});
 const visiblePdf=canPdfSpread&&pdfVisible?.section===section?pdfVisible:pdfPageWindow(section+1,count,false);
 const pdfLocationLabel=visiblePdf.first===visiblePdf.last?'原第 '+visiblePdf.first+' 页':'原第 '+visiblePdf.first+'–'+visiblePdf.last+' 页';
 const trial=content?.access?.can_read_full===false||book.access?.can_read_full===false;
 const isEpub=content?.version.format==='epub'&&mode==='epub'&&!trial;
 const isText=!!content&&!isEpub&&!(isPdf&&mode==='original');
 const loadBody=()=>{
  if(bodyRequest.current)return bodyRequest.current;
  const signal=lifetime.current?.signal;
  setBodyLoading(true);setBodyError('');
  const pending=api<Content>('/versions/'+versionId+'/content?structure=true','GET',undefined,{signal})
   .then(value=>{if(!signal?.aborted)setContent(value);return value;})
   .catch(error=>{if(!signal?.aborted)setBodyError(error.message);throw error;})
   .finally(()=>{if(bodyRequest.current===pending){bodyRequest.current=null;setBodyLoading(false);}});
  bodyRequest.current=pending;return pending;
 };
 const wantsBody=!!content?.summary_only&&(isText||!isEpub&&!!searchQuery||pdfOriginal&&panel==='listen');
 useEffect(()=>{if(wantsBody)void loadBody().catch(()=>{});},[wantsBody,versionId]);
 const authorizedPdfPages=content?.sections.length??0;
 const figureKey=!offline&&isPdf?versionId+':'+authorizedPdfPages:'';
 const pdfFigures=figureData?.key===figureKey?figureData.items:undefined;
 useEffect(()=>{
  if(!figureKey||!isText||figureData?.key===figureKey)return;
  let live=true;
  onlineApi<{figures:PdfFigureMeta[]}>('/versions/'+encodeURIComponent(versionId)+'/figures')
   .then(result=>{if(live)setFigureData({key:figureKey,items:pdfReflowFigures(result.figures,versionId,authorizedPdfPages)});})
   .catch(()=>{/* Original page preview still works if figure indexing is unavailable. */});
  return()=>{live=false;};
 },[figureKey,isText,versionId,authorizedPdfPages,figureData?.key]);
 const searchBlocks=useMemo(()=>!isEpub&&hasQuery&&content&&!content.summary_only?buildTextStructure(content.sections,book.title,content.version.format).blocks:[],[isEpub,hasQuery,content,book.title]);
 const textMatches=useMemo(()=>findReaderMatches(searchBlocks,searchQuery),[searchBlocks,searchQuery]);
 const spread=(isPdf?pdfTextSpread!=='single'&&!mobile:prefs.readingColumns===2)&&(prefs.textWidthMode!=='fixed'||maximized);
 useEffect(()=>{
  if(!loaded||!viewport.current)return;
  const element=viewport.current;
  const resize=new ResizeObserver(()=>setStageWidth(element.clientWidth));
  resize.observe(element);setStageWidth(element.clientWidth);
  return()=>resize.disconnect();
 },[loaded]);
 useEffect(()=>{
  setEpubMatches([]);setSearchError(false);
  if(!isEpub||!searchQuery){setSearching(false);return;}
  const search=new AbortController();
  setSearching(true);
  const timer=setTimeout(()=>{
   const results=epub.current?.search(searchQuery,search.signal);
   if(!results){setSearching(false);return;}
   results.then(matches=>{if(!search.signal.aborted)setEpubMatches(matches);})
    .catch(()=>{if(!search.signal.aborted)setSearchError(true);})
    .finally(()=>{if(!search.signal.aborted)setSearching(false);});
  },240);
  return()=>{search.abort();clearTimeout(timer);};
 },[isEpub,searchQuery]);
 const readingAudioKey=isText&&textLocation.screenKey?'text:'+textLocation.screenKey:isEpub&&epubScreen?'epub:'+epubScreen:
  isPdf&&mode==='original'&&renderedPdf?.section===section?'pdf:'+section:'';
 const surfaceKey=isText&&readingAudioKey?versionId+':'+readingAudioKey:undefined;
 const getSpeechSurface=()=>{
  const article=viewport.current?.querySelector<HTMLElement>('.text-page-visible');
  if(!article)return;
  const cached=speechSurface.current;
  if(cached?.article===article&&cached.runs.length>0&&cached.runs.every(run=>run.node.isConnected&&article.contains(run.node)))return cached;
  const surface=captureSpeechSurface(article);speechSurface.current=surface;return surface;
 };
 const getSpeechParagraphs=()=>getSpeechSurface()?.paragraphs??[];
 const startParagraph=(offset:number)=>{
  if(!surfaceKey)return;
  lastActivity.current=Date.now();setSelection(null);speech.start(undefined,offset);
  if(mobile||innerWidth<760)setPanel('');
 };
 useLayoutEffect(()=>{
  if(!loaded||!readingAudioKey)return;
  speech.update({key:versionId+':'+readingAudioKey,
   hasNext:isText?textLocation.canNext!==false:isEpub?!epubAtEnd:section+1<count,
   read:()=>isText?getSpeechSurface()?.text||'':isEpub?epub.current?.visibleText()||'':selected?.text||'',
   empty:isPdf?'本页没有可朗读文字，请先识别这一页再继续。':undefined});
 });
 const indexStore=textIndex&&content?{...textIndex,source:textIndexSource(versionId,content.version.format,book.title,
  content.reflowRevision??0,content.sections.length,content.version.text_pages??0)}:undefined;
 const chrome=readerChromeState({mobile,immersive,maximized,visible:chromeVisible,busy:!!(panel||editor||ocrDialog||region||originalPreview||figurePreview)});
 const focusReading=chrome.focusMode;
 const canText=!!selected?.text.trim()||!!content?.summary_only&&!!content.version.pages&&content.version.text_pages===content.version.pages;
 const fraction=isText?textLocation.fraction:isEpub?(epubAtEnd?1:epubFraction):(section+1)/count;
 const hasLastText=useMemo(()=>!!content?.sections.at(-1)?.text.trim(),[content]);
 const pdfOnLast=pdfOriginal&&!!content?.version.pages&&visiblePdf.last===count;
 const pdfReady=pdfOnLast&&renderedPdf?.section===section&&renderedPdf.zoom===zoom&&renderedPdf.last===visiblePdf.last&&renderedPdf.first===visiblePdf.first;
 const trialEndVisible=loaded&&trial&&(isText?!textLocation.pending&&textLocation.canNext===false:isPdf?pdfReady&&pdfBottomVisible:false);
 useEffect(()=>{
  if(!trial){setTrialDialog(false);return;}
  if(!offline&&trialEndVisible&&!panel&&!editor&&!selection&&!region&&!ocrDialog&&!originalPreview&&!figurePreview&&trialEndSeen.current!==versionId){
   trialEndSeen.current=versionId;setTrialDialog(true);
  }
 },[trial,offline,trialEndVisible,panel,editor,selection,region,ocrDialog,originalPreview,figurePreview,versionId]);
 const endVisible=loaded&&!trial&&!content?.version.error&&!panel&&!editor&&!ocrDialog&&!region&&
  (isText?!textLocation.pending&&textLocation.canNext===false&&hasLastText:isEpub?epubAtEnd:pdfReady&&pdfBottomVisible);
 const [restarted,setRestarted]=useState(false);
 const finished=markedFinished||!restarted&&book.status==='finished';
 const chromeShown=chrome.shown;
 useLayoutEffect(()=>{
  if(readerRoot.current)return observeReaderInsets(readerRoot.current,chromeShown);
 },[loaded,chromeShown,isPdf,mode]);
 useEffect(()=>{
  if(mobile&&readerRoot.current)return observeReaderKeyboard(readerRoot.current);
 },[mobile,loaded]);
 current.current={section,mode,panel,content,selected,editor,ocrDialog,immersive,focusReading,fraction,region,selection,prefs,zoom,isText,textLocation,endVisible,finished,count,visiblePdf};
 const publishNotes=(saved:Note[])=>{noteStore.current=saved;setNotes(saved);};
 const rememberNote=(note:Note)=>publishNotes([note,...noteStore.current.filter(item=>item.id!==note.id)]);
 const refreshNotes=async()=>{
  const starting=noteStore.current;
  const fresh=await api<Note[]>('/notes?book_id='+book.id);
  if(noteStore.current===starting)publishNotes(fresh);
 };
 const preview=selection?.status==='saving'?selection:null;
 const pageNotes=useMemo(()=>{
  const active=notes.filter(note=>!note.version_id||note.version_id===versionId);
  if(!preview||active.some(note=>note.kind==='highlight'&&passageKey(note)===preview.key))return active;
  return [{id:'pending-highlight',book_id:book.id,version_id:versionId,kind:'highlight',quote:preview.quote,note:'',
   page:(preview.anchor.section??0)+1,anchor:preview.anchor,color:'yellow',important:true,revision:0,updated:''},...active];
 },[notes,preview,book.id,versionId]);
 useEffect(()=>{
  if(!loaded)return;
  const view=viewport.current;
  if(view)return observePassageSelection(view.ownerDocument,()=>viewport.current,()=>readPassage.current());
 },[loaded]);
 useEffect(()=>{
  if(!offlineKey)return;
  let live=true,timer:ReturnType<typeof setTimeout>|undefined,applied=0;
  const refresh=()=>{
   clearTimeout(timer);
   const reading=current.current;
   if(reading.isText&&(reading.selection||reading.editor||window.getSelection()?.toString().trim())){
    timer=setTimeout(refresh,850);return;
   }
   applied=Date.now();
   void api<Content>('/versions/'+versionId+'/content?structure=true').then(value=>{
    if(live)setContent(previous=>(previous?.reflowRevision??0)>(value.reflowRevision??0)?previous:value);
   }).catch(()=>{});
  };
  const updated=(event:Event)=>{
   if((event as CustomEvent).detail===offlineKey)refresh();
  };
  const partial=(event:Event)=>{
   const detail=(event as CustomEvent<{key:string;pages:number[]}>).detail;
   if(detail.key!==offlineKey)return;
   const wanted=awaitingText.current;
   if(wanted!==null&&detail.pages.includes(wanted+1)||Date.now()-applied>=800)refresh();
   else{clearTimeout(timer);timer=setTimeout(refresh,Math.max(30,800-(Date.now()-applied)));}
  };
  window.addEventListener('offline-ocr',updated);
  window.addEventListener('offline-ocr-partial',partial);
  return()=>{live=false;clearTimeout(timer);window.removeEventListener('offline-ocr',updated);window.removeEventListener('offline-ocr-partial',partial);};
 },[offlineKey,api,versionId]);
 useEffect(()=>{
  if(loaded&&isPdf&&mode==='original')requestBackgroundOcr?.(section+1);
 },[loaded,isPdf,mode,section,requestBackgroundOcr]);
 useEffect(()=>{
  const wanted=awaitingText.current;
  if(mode!=='original'||wanted===null||!content||ocrDialog||editor)return;
  const available=content.sections[wanted]?.text.trim()?wanted:content.sections.findIndex(item=>!!item.text.trim());
  if(available<0)return;
  awaitingText.current=null;restore.current=null;
  textTarget.current={section:available,paragraph:0,offset:0};
  setSelection(null);setRegion(false);setMode('text');
  notify('文字已就绪，可以开始阅读。');
 },[content,mode,ocrDialog,editor]);
 useEffect(()=>{
  if(!offline)return;
  const pull=()=>{void refreshNotes().catch(()=>{});};
  window.addEventListener('offline-sync',pull);
  return()=>window.removeEventListener('offline-sync',pull);
 },[offline,book.id,api]);
 const markFinished=()=>{setMarkedFinished(true);onChange();};
 const persistPosition=async(completed=false,manual=false)=>{
  const state=current.current;if(!initialized.current||!state.content||restore.current||state.isText&&state.content.summary_only)return;
  if(completed&&(state.content.access?.can_read_full===false||book.access?.can_read_full===false))return;
  if(completed&&(state.finished||completionSaving.current||!manual&&(!state.endVisible||document.hidden||document.querySelector('dialog[open]'))))return;
  if(completed)completionSaving.current=true;
  try{
   await api('/progress/'+versionId,'PUT',{section:state.section,mode:state.mode,scroll:viewport.current?.scrollTop||0,cfi:epubSection.current===state.section?epubCfi.current:'',fraction:completed?1:state.fraction,...(state.isText?{textAnchor:state.textLocation.anchor}: {}),...(completed?{completed:true}:{})});
   if(completed){markFinished();if(!manual)notify('已读到末尾，标为已读');}
   setSync(savedLabel);
  }finally{if(completed)completionSaving.current=false;}
 };
 const queueSave=()=>{clearTimeout(progressTimer.current);progressTimer.current=setTimeout(()=>run(actions.current.persistPosition()),600);};

 useEffect(()=>{
  const controller=new AbortController();lifetime.current=controller;
  const {signal}=controller;
  let live=true;
  const params=new URLSearchParams(location.hash.split('?')[1]||'');
  const hasNote=params.has('note');
  const summary=!offline&&startWithSourceSummary(book,versionId,hasNote);
  const version=book.versions.find(item=>item.id===versionId);
  if(summary)void (version?.format==='pdf'?loadPdfPage():loadEpubPage()).catch(()=>{});
  const get=<T,>(path:string)=>api<T>(path,'GET',undefined,{signal});
  const contentPath='/versions/'+versionId+'/content?structure=true';
  const notesPath='/notes?book_id='+book.id;
  Promise.all([get<Content>(contentPath+(summary?'&summary=true':'')),get<any>('/progress/'+versionId),get<Preferences>('/preferences'),
   hasNote||offline?get<Note[]>(notesPath):Promise.resolve([] as Note[])]).then(async ([c,p,pr,n])=>{
   if(!live)return;
   if(params.get('restart')==='1'){
    const url=location.hash;
    const mode=p.mode||(c.version.format==='pdf'?'original':c.version.format==='epub'?'epub':'text');
    const start={section:0,mode,scroll:0,cfi:'',fraction:0};
    await api('/progress/'+versionId,'PUT',{...start,restart:true},{signal});
    if(!live||location.hash!==url)return;
    p=start;setRestarted(true);
    for(const key of ['restart','note','section'])params.delete(key);
    const search=params.toString();history.replaceState(history.state,'',url.split('?')[0]+(search?'?'+search:''));
   }
   const source=n.find(x=>x.id===params.get('note'));
   const sourceTarget=source?noteReadingTarget(source,c.version.format):null;
   const initialMode=c.version.format==='epub'&&c.access?.can_read_full===false?'text':sourceTarget?sourceTarget.mode:p.mode||(c.version.format==='pdf'?'original':c.version.format==='epub'?'epub':'text');
   if(c.summary_only&&initialMode==='text')c=await get<Content>(contentPath);
   if(!live)return;
   const initial=sourceTarget?.section??(params.has('section')?Number(params.get('section')):p.section||0);
   textTarget.current=sourceTarget?{section:initial,paragraph:sourceTarget.paragraph??0,offset:sourceTarget.textOffset??0}:(!params.has('section')&&p.textAnchor)||{section:initial,paragraph:0,offset:0};
   if(!sourceTarget&&!params.has('section')&&!p.textAnchor&&p.mode==='text'&&p.scroll>0&&p.fraction){
    const paragraphs=(c.sections[initial]?.text||'').split(/\n+/).filter(Boolean);let remaining=Math.max(0,Math.min(1,p.fraction*c.sections.length-initial))*paragraphs.reduce((sum,text)=>sum+text.length,0);
    for(let i=0;i<paragraphs.length;i++){if(remaining<paragraphs[i].length){textTarget.current={section:initial,paragraph:i,offset:Math.floor(remaining)};break;}remaining-=paragraphs[i].length;}
   }
   setContent(c);setSection(Math.max(0,Math.min(initial,Math.max(0,(c.version.format==='pdf'?c.version.pages||readerSectionCount(c):readerSectionCount(c))-1))));
   setMode(initialMode);
   const initialCfi=sourceTarget?sourceTarget.cfi||'':(p.mode==='text'?'':p.cfi)||'';
   setEpubTarget(initialCfi);epubCfi.current=initialCfi;epubSection.current=initialCfi?initial:null;
   setEpubFraction(p.fraction||0);setPrefs({...defaults,...pr,fontSize:textSize(pr.fontSize??TEXT_SIZE_DEFAULT)});publishNotes(n);
   restore.current=sourceTarget?{top:sourceTarget.scroll||0,paragraph:sourceTarget.scroll===undefined?sourceTarget.paragraph:undefined}:{top:params.has('section')?0:p.scroll||0};
   initialized.current=true;setLoaded(true);
   if(!hasNote&&!offline){
    const starting=noteStore.current;
    void get<Note[]>(notesPath).then(fresh=>{if(live&&noteStore.current===starting)publishNotes(fresh);}).catch(()=>{});
   }
  }).catch(e=>{if(live)setSync(e.message);});
  return()=>{live=false;controller.abort();bodyRequest.current=null;clearTimeout(progressTimer.current);};
 },[book.id,versionId,book.access?.can_read_full]);
 useEffect(()=>{
  if(offline||!content?.layout_pending)return;
  let active=true,timer:ReturnType<typeof setTimeout>;
  const apply=(latest:Content)=>{
   if(!active)return;
   const c=current.current;
   if(readingPointer.current||c.selection||c.editor||document.querySelector('dialog[open]')||window.getSelection()?.toString().trim()||Date.now()-lastActivity.current<800){timer=setTimeout(()=>apply(latest),500);return;}
   setContent(previous=>previous?.version.id===latest.version.id?latest:previous);
  };
  const poll=async()=>{
   try{
    const latest=await api<Content>('/versions/'+versionId+'/content?structure=true');if(!active)return;
    if(latest.layout_pending)timer=setTimeout(poll,2000);else apply(latest);
   }catch{if(active)timer=setTimeout(poll,5000);}
  };
  timer=setTimeout(poll,1500);return()=>{active=false;clearTimeout(timer);};
 },[content?.layout_pending,versionId]);
 const restorePosition=()=>{
   const view=viewport.current;const target=restore.current;
   if(view&&target){view.scrollTop=target.bottom?view.scrollHeight:target.ratio!==undefined?target.ratio*Math.max(0,view.scrollHeight-view.clientHeight):target.top||0;restore.current=null;}
   if(view&&target?.paragraph!==undefined)view.querySelector(`[data-paragraph="${target.paragraph}"]`)?.scrollIntoView({block:'center'});
   queueSave();
 };
 useEffect(()=>{
  if(!loaded||isText||content?.version.format==='pdf'&&mode==='original')return;
  const frame=requestAnimationFrame(restorePosition);
  return()=>cancelAnimationFrame(frame);
 },[loaded,section,mode,content,isText]);
 useEffect(()=>{
  const view=viewport.current,page=view?.querySelector('[data-pdf-sheet="'+count+'"][data-pdf-ready]');
  if(!pdfReady||!view||!page){setPdfBottomVisible(false);return;}
  let frame=0;
  const measure=()=>{const box=view.getBoundingClientRect();setPdfBottomVisible(pdfEndVisible(visiblePdf.last-1,count,!restore.current,page.getBoundingClientRect().bottom-box.top,box.height));};
  const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(measure);};
  const observer=new ResizeObserver(schedule);observer.observe(view);observer.observe(page);
  view.addEventListener('scroll',schedule,{passive:true});measure();
  return()=>{observer.disconnect();cancelAnimationFrame(frame);view.removeEventListener('scroll',schedule);};
 },[pdfReady,visiblePdf.last,section,count]);
 const restartOnFirstScreen=restarted&&(isText?!textLocation.canPrevious:section===0&&(!isEpub||epubFraction<=0));
 useEffect(()=>{
  if(!endVisible||finished||restartOnFirstScreen)return;
  let timer:ReturnType<typeof setTimeout>;
  const schedule=()=>{clearTimeout(timer);if(!document.hidden)timer=setTimeout(()=>run(actions.current.persistPosition(true)),1800);};
  document.addEventListener('visibilitychange',schedule);schedule();
  return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',schedule);};
 },[endVisible,finished,section,mode,restartOnFirstScreen]);
 useEffect(()=>{
  pendingStart.current=Date.now();
  const active=()=>{lastActivity.current=Date.now();};const visibility=()=>{if(offline&&document.hidden)record(true);pendingStart.current=Date.now();};
  for(const event of ['pointerdown','keydown','scroll','wheel','touchstart'])window.addEventListener(event,active,true);
  document.addEventListener('visibilitychange',visibility);
  const record=(leaving=false)=>{
   const end=Date.now();const start=pendingStart.current;pendingStart.current=end;const c=current.current;
   if(end-start<1000||!initialized.current||(!leaving&&(document.hidden||(!offline&&!document.hasFocus())))||end-lastActivity.current>(prefs.idle||5)*60000||c.panel==='settings'||c.editor||c.ocrDialog||(!c.selected&&(!c.content?.summary_only||c.isText)))return;
   const exposures:{anchor:string;words:number}[]=[];
   if(end-lastActivity.current>=2000){
    const view=viewport.current?.getBoundingClientRect();const elements=Array.from(viewport.current?.querySelectorAll<HTMLElement>(c.isText?'.text-page-visible [data-paragraph]':'[data-word-anchor]')||[]);
    if(view)for(const el of elements){
     const r=el.getBoundingClientRect();if(r.top<view.top||r.bottom>view.bottom||r.left<view.left||r.right>view.right||r.height===0||el.dataset.paragraph!==undefined&&(!el.hasAttribute('data-reading-block')||Number(el.dataset.paragraph)<0)||Number(el.dataset.textStart)>0||el.dataset.textClipped==='true')continue;
     const txt=el.textContent||'';const words=(txt.match(/[\u3400-\u9fff]/g)||[]).length+(txt.replace(/[\u3400-\u9fff]/g,' ').match(/[A-Za-z]+|\d+/g)||[]).length;
     if(words)exposures.push({anchor:el.dataset.wordAnchor||`s${el.dataset.section??c.section}:p${el.dataset.paragraph}`,words});if(exposures.length===100)break;
    }
   }
   run(api<{experience?:{level_up:{number:number;label:string}|null}}>('/activity','POST',{id:crypto.randomUUID(),book_id:book.id,version_id:versionId,start:new Date(start).toISOString(),end:new Date(end).toISOString(),exposures}).then(result=>{
    if(leaving)return;
    setSync(savedLabel);
    const level=result?.experience?.level_up;
    if(!offline&&level)notify(t('阅读等级升至 Lv. {level} · {name}',{level:level.number,name:t(level.label)}));
   }));
  };
  const timer=setInterval(record,15000);
  return()=>{if(offline&&!document.hidden)record(true);clearInterval(timer);for(const event of ['pointerdown','keydown','scroll','wheel','touchstart'])window.removeEventListener(event,active,true);document.removeEventListener('visibilitychange',visibility);};
 },[book.id,versionId,prefs.idle]);
 useEffect(()=>{const query=matchMedia(mobileReaderQuery);const changed=()=>setMobile(query.matches);query.addEventListener('change',changed);return()=>query.removeEventListener('change',changed);},[]);
 useEffect(()=>{const changed=()=>{const full=!!document.fullscreenElement;setMaximized(full);setChromeVisible(!full);if(full)setPanel('');};document.addEventListener('fullscreenchange',changed);return()=>document.removeEventListener('fullscreenchange',changed);},[]);
 useEffect(()=>{
  const pointer=()=>{keyboardFocus.current=false;readingPointer.current=true;},released=()=>{readingPointer.current=false;},key=()=>{keyboardFocus.current=true;};
  window.addEventListener('pointerdown',pointer,true);window.addEventListener('touchstart',pointer,{capture:true,passive:true});window.addEventListener('keydown',key,true);
  for(const name of ['pointerup','pointercancel','touchend','touchcancel'])window.addEventListener(name,released,true);
  window.addEventListener('blur',released);
  return()=>{window.removeEventListener('pointerdown',pointer,true);window.removeEventListener('touchstart',pointer,true);window.removeEventListener('keydown',key,true);for(const name of ['pointerup','pointercancel','touchend','touchcancel'])window.removeEventListener(name,released,true);window.removeEventListener('blur',released);};
 },[]);
 useEffect(()=>{
  if(mobile||!focusReading||!chromeVisible||panel||selection||editor||ocrDialog||region)return;
  let timer:ReturnType<typeof setTimeout>;
  const hide=()=>{
   const remaining=2600-(Date.now()-lastActivity.current);
   if(remaining>0){timer=setTimeout(hide,remaining);return;}
   const active=document.activeElement;
   if(active?.closest('.reader-page-form,.reader-mode-select')){timer=setTimeout(hide,2600);return;}
   if(active?.closest('.reader-header,.reader-footer,.reader-scale-bar,.pdf-toolbar')){if(keyboardFocus.current){timer=setTimeout(hide,2600);return;}viewport.current?.focus({preventScroll:true});}
   setChromeVisible(false);
  };
  timer=setTimeout(hide,2600);
  return()=>clearTimeout(timer);
 },[mobile,focusReading,chromeVisible,panel,selection,editor,ocrDialog,region]);

 const goSection=(next:number,target:Restore={top:0})=>{
  const c=current.current;if(next<0||next>=c.count)return;
  if(c.isText){textPages.current?.locate({section:next,paragraph:0,offset:0});setSelection(null);return;}
  if(c.content?.version.format==='epub'&&c.mode==='epub')run(Promise.resolve(epub.current?.locate(next)));
  if(next===c.section){const view=viewport.current;if(view){view.scrollTop=target.bottom?view.scrollHeight:target.ratio!==undefined?target.ratio*Math.max(0,view.scrollHeight-view.clientHeight):target.top||0;queueSave();}return;}
  restore.current=target;setSection(next);setSelection(null);setEpubTarget('');
 };
 const turn=(direction:number)=>{
  const c=current.current;lastActivity.current=Date.now();
  if(c.editor||c.ocrDialog||document.querySelector('dialog[open]'))return;setSelection(null);
  if(c.isText){textPages.current?.turn(direction);return;}
  if(c.content?.version.format==='epub'&&c.mode==='epub'){run(Promise.resolve(epub.current?.turn(direction)));return;}
  if(c.content?.version.format==='pdf'&&c.mode==='original'){goSection(direction<0?c.visiblePdf.first-2:c.visiblePdf.last);return;}
 };
 function advanceSpokenPage(){
  const c=current.current;lastActivity.current=Date.now();
  if(c.editor||c.ocrDialog||document.querySelector('dialog[open]'))throw new Error('编辑结束后可以继续朗读。');
  if(c.isText){textPages.current?.turn(1);return;}
  if(c.mode==='epub')return epub.current?.forward();
  if(c.content?.version.format==='pdf')goSection(c.section+1);
 }
 const setImmersive=(enabled:boolean)=>{
  if(mobile){
   setMobileImmersive(enabled);try{localStorage.setItem(mobileImmersiveKey,enabled?'on':'off');}catch{/* Embedded storage may be unavailable. */}
   if(!enabled){
    setMaximized(false);
    if(document.fullscreenElement)void document.exitFullscreen().catch(()=>{});
   }
  }
  else setDesktopImmersive(enabled);
  setChromeVisible(!enabled);setPanel('');
 };
 const toggleImmersive=()=>{setImmersive(!immersive);viewport.current?.focus({preventScroll:true});};
 const toggleFullscreen=async()=>{
  if(document.fullscreenElement){await document.exitFullscreen();return;}
  if(maximized){setMaximized(false);setChromeVisible(true);return;}
  setMaximized(true);setChromeVisible(false);setPanel('');setSelection(null);window.getSelection()?.removeAllRanges();viewport.current?.focus({preventScroll:true});
  if(!setNativeFullscreen&&document.fullscreenEnabled&&document.documentElement.requestFullscreen){try{await document.documentElement.requestFullscreen();}catch{/* Full-window reading remains available in embedded browsers. */}}
 };
 const shortcut=(event:KeyboardEvent)=>{
  const target=event.target as Element|null;
  const editable=!!target?.closest?.('input,textarea,select,[contenteditable=true]')||event.key===' '&&!!target?.closest?.('button,a');
  const modal=!!document.querySelector('dialog[open]');
  if(event.key==='Escape'&&!modal&&!editable){if(panel){setPanel('');return;}if(selection){setSelection(null);return;}if(mobile&&immersive&&!chromeShown){setChromeVisible(true);return;}if(immersive){setImmersive(false);return;}if(maximized&&!document.fullscreenElement)setMaximized(false);}
  const action=readingShortcut(event.key,{editable,modal,shift:event.shiftKey,modified:event.ctrlKey||event.metaKey||event.altKey});
  if(!action)return;event.preventDefault();
  if(action==='previous'||action==='next')turn(action==='previous'?-1:1);else if(action==='immersive')toggleImmersive();else run(toggleFullscreen());
 };
 actions.current={persistPosition,shortcut,turn};
 useLayoutEffect(()=>{
  if(!loaded||!registerExitSave)return;
  return registerExitSave(async()=>{clearTimeout(progressTimer.current);await actions.current.persistPosition();});
 },[loaded,registerExitSave]);
 useEffect(()=>{const handler=(event:KeyboardEvent)=>actions.current.shortcut(event);window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);},[]);
 const handleGesture=(result:ReadingGesture|null)=>{
  const c=current.current;if(!result||c.panel||c.region||c.editor||c.ocrDialog||c.selection||document.querySelector('dialog[open]'))return;
  lastActivity.current=Date.now();
  if(result.action==='controls'){if(c.focusReading)setChromeVisible(value=>!value);return;}
  if(result.source==='swipe'&&!canSwipe())return;
  if(result.source==='swipe'||c.prefs.tapToTurn!==false)turn(result.action==='previous'?-1:1);
 };
 const canSwipe=()=>{const c=current.current;return !c.panel&&!c.region&&!c.editor&&!c.ocrDialog&&!c.selection&&!document.querySelector('dialog[open]')&&readingSwipeAllowed({enabled:c.prefs.swipeToTurn,pdfPanning:c.content?.version.format==='pdf'&&c.mode==='original'&&c.zoom>1,viewportScale:window.visualViewport?.scale});};
 const hasReadingSelection=()=>{const selected=window.getSelection();return !!selected?.toString().trim()&&!!viewport.current?.contains(selected.anchorNode)&&!selected.anchorNode?.parentElement?.closest('.text-page-measure');};
 const interactiveTarget=(target:EventTarget|null)=>!!(target as Element)?.closest?.('button,a,input,select,textarea,[contenteditable=true],.pdf-mark,.pdf-toolbar');
 const pointerSample=(event:ReactPointerEvent|ReactMouseEvent)=>({id:(event as ReactPointerEvent).pointerId??0,x:event.clientX,y:event.clientY,at:Date.now(),touch:(event as ReactPointerEvent).pointerType==='touch',button:event.button,selected:hasReadingSelection(),interactive:interactiveTarget(event.target)});
 const touchSample=(touch:Pick<Touch,'identifier'|'clientX'|'clientY'>,target:EventTarget|null)=>({id:touch.identifier,x:touch.clientX,y:touch.clientY,at:Date.now(),touch:true,selected:hasReadingSelection(),interactive:interactiveTarget(target)});
 const inputContext=()=>{const box=viewport.current?.getBoundingClientRect();return{left:box?.left||0,width:box?.width||0,blocked:false};};
 const pointerDown=(event:ReactPointerEvent)=>gesture.current.start('pointer',pointerSample(event));
 const pointerMove=(event:ReactPointerEvent)=>gesture.current.move('pointer',pointerSample(event));
 const pointerUp=(event:ReactPointerEvent)=>{
  handleGesture(gesture.current.end('pointer',pointerSample(event),inputContext()));
 };
 // EPUB page margins belong to the renderer host, outside its iframe. Capture
 // that stream before foliate's host listeners so it shares our settings and
 // deduplication. Events from the inner document use EpubPage's own adapter.
 const touchStart=(event:TouchEvent)=>{if(isEpub)event.stopPropagation();for(const touch of Array.from(event.changedTouches))gesture.current.start('touch',touchSample(touch,event.target));};
 const touchMove=(event:TouchEvent)=>{if(isEpub)event.stopPropagation();let claimed=false;for(const touch of Array.from(event.changedTouches))if(gesture.current.move('touch',touchSample(touch,event.target),inputContext()))claimed=true;return claimed&&canSwipe();};
 const touchEnd=(event:TouchEvent)=>{if(isEpub)event.stopPropagation();for(const touch of Array.from(event.changedTouches))handleGesture(gesture.current.end('touch',touchSample(touch,event.target),inputContext()));};
 const touchCancel=(event:TouchEvent)=>{if(isEpub)event.stopPropagation();for(const touch of Array.from(event.changedTouches))gesture.current.cancel('touch',touch.identifier);};
 const nativeTouch=useRef({start:touchStart,move:touchMove,end:touchEnd,cancel:touchCancel});nativeTouch.current={start:touchStart,move:touchMove,end:touchEnd,cancel:touchCancel};
 useEffect(()=>{const target=viewport.current;if(target)return bindReadingTouch(target,{start:e=>nativeTouch.current.start(e),move:e=>nativeTouch.current.move(e),end:e=>nativeTouch.current.end(e),cancel:e=>nativeTouch.current.cancel(e)});},[loaded]);
 const nativeClick=(event:ReactMouseEvent)=>{
  if(current.current.selection){
   if(!(event.target as Element)?.closest?.('[data-reading-block],.textLayer span,button,a,input,select,textarea,[contenteditable=true]'))
    setSelection(null);
   return;
  }
  handleGesture(gesture.current.click(pointerSample(event),inputContext(),event.detail===0));
 };
 const addNote=async(value:SelectionData,kind:string,note='',important=false)=>{
  const saved=await api<Note>('/notes','POST',{book_id:book.id,version_id:versionId,kind,quote:value.quote,note,
   page:(value.anchor.section??section)+1,anchor:{section,...value.anchor},...(important?{important}:{} )});
  rememberNote(saved);return saved;
 };
 const savedHighlight=(key:string)=>noteStore.current.find(note=>note.version_id===versionId&&note.kind==='highlight'&&note.important&&passageKey(note)===key);
 const ensureHighlight=(value:PassageSelection)=>{
  const key=passageKey(value),existing=savedHighlight(key);
  if(existing)return Promise.resolve(existing);
  const queued=marking.current.get(key);if(queued)return queued;
  const task=addNote(value,'highlight','',true).finally(()=>marking.current.delete(key));
  marking.current.set(key,task);return task;
 };
 const commitHighlight=(value:PassageSelection)=>{
  const key=passageKey(value);
  setSelection({...value,key,status:savedHighlight(key)?'saved':'saving'});
  const progress=(status:HighlightSelection['status'])=>setSelection(current=>current?.key===key?{...current,status}:current);
  void ensureHighlight(value).then(()=>progress('saved'),()=>progress('error'));
 };
 const showPassage=(value:PassageSelection,clear:()=>void)=>{
  if(!loaded||panel||region||editor||document.querySelector('dialog[open]'))return;
  clear();commitHighlight(value);
 };
 readPassage.current=()=>{
  if(isEpub||!viewport.current)return;
  const value=capturePassage(viewport.current,section,isText);
  if(value)showPassage(value,()=>viewport.current?.ownerDocument.getSelection()?.removeAllRanges());
 };
 const saveNote=async(value:SelectionData,kind:string,note='')=>{await addNote(value,kind,note);setSelection(null);setEditor(null);notify(savedLabel);};
 const saveEditedNote=async(target:Note,note:string)=>{
  if(target.note!==note)rememberNote(await api<Note>('/notes/'+target.id,'PATCH',{note,revision:target.revision}));
  setSelection(null);setEditor(null);notify(savedLabel);
 };
 const saveEditor=async(value:NoteEditor,text:string)=>{
  if(editorRequest.current)return;
  editorRequest.current=true;setEditorSaving(true);
  try{
   if(value.intent==='remark')await saveEditedNote(await ensureHighlight(value),text);
   else if(value.editId){
    const target=noteStore.current.find(note=>note.id===value.editId);
    if(!target)throw new Error('笔记已变化，请关闭编辑框后重新打开。');
    await saveEditedNote(target,text);
   }else{
    if(value.intent==='note')await ensureHighlight(value);
    await saveNote(value,value.kind,text);
   }
  }finally{editorRequest.current=false;setEditorSaving(false);}
 };
 const bookmark=()=>{
  if(isText){const target=textPages.current?.location().anchor||textTarget.current;return saveNote({quote:'',anchor:{section:target.section,offset:target.paragraph,textOffset:target.offset,mode:'text'}},'bookmark',`阅读第 ${(textLocation.referencePage??0)+1} 页`);}
  const view=viewport.current;const box=view?.getBoundingClientRect();
  const paragraph=box?Array.from(view?.querySelectorAll<HTMLElement>('[data-paragraph]')||[]).find(element=>element.getBoundingClientRect().bottom>box.top):undefined;
  return saveNote({quote:'',anchor:{section,mode,scroll:view?.scrollTop||0,offset:Number(paragraph?.dataset.paragraph||0),cfi:isEpub&&epubSection.current===section?epubCfi.current:undefined}},'bookmark',selected?.title||'书签');
 };
 const jump=(note:Note)=>{
  if(note.version_id&&note.version_id!==versionId){go('/read/'+book.id+'/'+note.version_id+'?note='+encodeURIComponent(note.id));return;}
  const target=noteReadingTarget(note,content?.version.format||'txt');
  const nextMode=target.mode;
  if(nextMode==='text'){
   textTarget.current={section:target.section,paragraph:target.paragraph??0,offset:target.textOffset??0};
   if(isText)textPages.current?.locate(textTarget.current);
   setSection(target.section);setMode('text');setPanel('');setSelection(null);restore.current=null;return;
  }
  goSection(target.section);
  setMode(nextMode);
  if(note.anchor.cfi){setEpubTarget(note.anchor.cfi);run(Promise.resolve(epub.current?.locate(note.anchor.cfi)));}
  restore.current=nextMode==='epub'?null:{top:target.scroll||0,paragraph:target.scroll===undefined?target.paragraph:undefined};
  if(nextMode!=='epub'&&target.section===section&&nextMode===mode)requestAnimationFrame(restorePosition);
  setPanel('');
 };
 const savePrefs=(value:Preferences)=>{
  const previous=current.current.prefs as Preferences;
  const change={...value,...(value.fontSize!==undefined?{fontSize:textSize(value.fontSize)}:{})};
  const next={...previous,...change};current.current.prefs=next;setPrefs(next);
  preferencesSave.current!.submit(change);
 };
 const changeTextSize=(direction:number)=>savePrefs({fontSize:textSize((current.current.prefs.fontSize||TEXT_SIZE_DEFAULT)+direction*2)});
 const openOcr=()=>{if(!offline&&!administrative){notify('请联系管理员处理此图书的文字识别。');return;}setOcrError('');setOcrReady(null);setOcrDialog(true);};
 const changeMode=(next:string)=>{
  if(next==='epub'&&trial)return;
  awaitingText.current=null;
  const apply=(source:Content|undefined)=>{
   const section=current.current.section as number;
   if(next==='text'&&isPdf&&!source?.sections.some(s=>s.text.trim())){
    if(requestBackgroundOcr){awaitingText.current=section;requestBackgroundOcr(section+1);notify('正在优先处理当前页，文字就绪后会打开重排。');}
    else{notify('此文档需要文字识别后才能重排');if(!offline||localOcr)openOcr();}
    return;
   }
   if(next==='text'){
    const readable=isPdf&&!source?.sections[section]?.text.trim()?source?.sections.findIndex((item,i)=>i>=section&&!!item.text.trim()):-1;
    textTarget.current={section:readable!==undefined&&readable>=0?readable:section,paragraph:0,offset:0};
   }
   if(next==='epub'){setEpubAtEnd(false);setEpubTarget(epubSection.current===section?epubCfi.current:'');}
   restore.current=next==='text'?null:{top:0};setMode(next);setSelection(null);setRegion(false);
  };
  if(next==='text'&&content?.summary_only){
   const signal=lifetime.current?.signal;
   void loadBody().then(value=>{if(!signal?.aborted&&current.current.mode===mode)apply(value);},error=>{if(!signal?.aborted)notify(error.message);});
  }else apply(content);
 };
 const seek=(value:number)=>{
  const ratio=Math.max(0,Math.min(1,value/100));if(isEpub){run(Promise.resolve(epub.current?.seek(ratio)));return;}
  if(isText){textPages.current?.seek(ratio);return;}
  if(isPdf&&mode==='original'){goSection(Math.round(ratio*(count-1)));return;}
  const target=Math.min(count-1,Math.floor(ratio*count));goSection(target,{ratio:ratio===1?1:ratio*count-target});queueSave();
 };
 const leave=async(after=onExit)=>{clearTimeout(progressTimer.current);try{await persistPosition();await preferencesSave.current!.flush();}catch{notify('阅读设置或位置暂未保存，请检查网络。');}if(document.fullscreenElement)await document.exitFullscreen().catch(()=>{});onChange();after();};
 const backLabel=t(offline?'返回离线书库':exitLabel||(shelfReading?'返回书单':'返回书库'));
 if(!content)return <div className="page"><button onClick={onExit}>{backLabel}</button><Loading/>{sync&&<p className="error">{sync}</p>}</div>;
 const toggle=(value:string)=>{setPanel(panel===value?'':value);setChromeVisible(true);};
 const clearHit=(next:string)=>{setQuery(next);setActiveMatch(-1);setTextHit(undefined);epub.current?.clearSearch();};
 const jumpMatch=(index:number)=>{
  const foundText=!isEpub?textMatches[index]:undefined,foundEpub=isEpub?epubMatches[index]:undefined;
  if(!foundText&&!foundEpub)return;
  const before={mode,section,anchor:{...textTarget.current},scroll:viewport.current?.scrollTop||0,cfi:epubCfi.current};
  setSearchHome(previous=>previous??before);
  lastActivity.current=Date.now();setSelection(null);setRegion(false);setActiveMatch(index);
  if(foundEpub)run(Promise.resolve(epub.current?.locate(foundEpub.cfi)));
  if(foundText){
   const {section,paragraph,offset}=foundText;
   const target={section,paragraph,offset,align:'start' as const};
   textTarget.current=target;restore.current=null;setTextHit(foundText);
   if(isText)textPages.current?.locate(target);
   else{setMode('text');setSection(section);}
  }
  if(mobile||innerWidth<1000)setPanel('');
 };
 const returnToReading=()=>{
  if(!searchHome)return;
  clearHit('');setSearchHome(null);setPanel('');setSelection(null);setRegion(false);
  if(searchHome.mode==='text'){
   textTarget.current=searchHome.anchor;restore.current=null;
   if(isText)textPages.current?.locate(searchHome.anchor);
  }else if(searchHome.mode==='epub'){
   restore.current=null;
   if(isEpub)run(Promise.resolve(epub.current?.locate(searchHome.cfi||searchHome.section)));
   else setEpubTarget(searchHome.cfi);
  }else{
   restore.current={top:searchHome.scroll};
   if(mode===searchHome.mode&&section===searchHome.section)requestAnimationFrame(restorePosition);
  }
  setMode(searchHome.mode);setSection(searchHome.section);
 };
 const directory:TextOutlineItem[]=isText?textOutline:(content.outline||[]).map(item=>({...item,paragraph:item.paragraph??0,offset:item.offset??0}));
 let activeDirectory=-1;
 for(let i=0;i<directory.length;i++){const item=directory[i];if(isEpub){if(item.href&&item.href===epubToc?.href||item.section===section&&item.label===epubToc?.label)activeDirectory=i;}else if(item.section<section||item.section===section&&(!isText||item.paragraph<=textTarget.current.paragraph))activeDirectory=i;}
 const goDirectory=(item:TextOutlineItem)=>{if(isText){textPages.current?.locate({section:item.section,paragraph:item.paragraph,offset:item.offset,align:'start'});setSelection(null);}else if(isEpub&&item.href&&!/^(?:[a-z][\w+.-]*:|\/\/)/i.test(item.href)){setEpubTarget(item.href);run(Promise.resolve(epub.current?.locate(item.href)));setSelection(null);}else goSection(item.section);if(mobile||innerWidth<1000)setPanel('');};
 const previousDisabled=isText?textLocation.canPrevious!==undefined?!textLocation.canPrevious:textLocation.page===0:pdfOriginal?visiblePdf.first===1:!isEpub&&section===0;
 const nextDisabled=isText?textLocation.canNext!==undefined?!textLocation.canNext:textLocation.page===textLocation.pages-1:pdfOriginal?visiblePdf.last>=count:!isEpub&&section===count-1;
 const modes=isPdf?[['original','原页'],['text','文字重排']]:content.version.format==='epub'&&!trial?[['epub','原书排版'],['text','纯文字']]:[];
 const wideSpread=spread&&wideReadingWidth(stageWidth,prefs.fontSize,prefs.margin);
 const paperWidth=readingPaperWidth(prefs,{viewportFit:mobile||maximized||wideSpread,followSize:!offline});
 const publisher=prefs.epubTypography!=='custom',epubFixed=epubLayout==='fixed';
 const epubColumns=chooseEpubColumns({width:stageWidth,mobile,layout:epubLayout,spread:prefs.epubSpread,fontSize:publisher?TEXT_SIZE_DEFAULT:prefs.fontSize,margin:prefs.margin});
 const epubSpreadControl=isEpub&&epubLayout==='reflow'&&<EpubSpreadControl value={prefs.epubSpread??'auto'} showingDouble={epubShowingSpread} onChange={epubSpread=>savePrefs({epubSpread})}/>;
 const epubFontSize=publisher?TEXT_SIZE_DEFAULT:prefs.fontSize;
 const epubPaperWidth=chooseEpubWidth({width:stageWidth,columns:epubColumns,mobile,fontSize:epubFontSize,mode:prefs.epubWidth,singleWidth:readingPaperWidth({...prefs,fontSize:epubFontSize},{viewportFit:maximized,followSize:!offline})});
 const epubLeaf=epubFixed?'1280px':epubPaperWidth===null?'100%':epubPaperWidth+'px';
 const navEntries=panel!=='navigate'?[]:directory.length?directory.map((item,index)=>({key:item.section+':'+item.paragraph+':'+index,label:item.label,level:item.level,active:index===activeDirectory,open:()=>goDirectory(item)})):
  (content.summary_only?Array.from({length:count},(_,n)=>({n,title:isPdf?'原第 '+(n+1)+' 页':'第 '+(n+1)+' 节'})):content.sections)
  .map(item=>({key:String(item.n),label:item.title,level:1,active:item.n===section,open:()=>{goSection(item.n);if(mobile||innerWidth<1000)setPanel('');}}));
 const navMatches=panel!=='navigate'?[]:isEpub?epubMatches.map(item=>({...item,key:item.cfi})):textMatches.map(item=>({...item,key:item.section+':'+item.paragraph+':'+item.offset,label:isPdf?'原第 '+(item.section+1)+' 页':content.sections[item.section]?.title||'正文'}));
 const widthChoice=offline||mobile||prefs.textWidthMode==='fixed'?String(prefs.textWidth??TEXT_WIDTH_DEFAULT):prefs.textWidthMode??'auto';
 const changeWidth=(choice:string)=>{
  if(offline||mobile){savePrefs({textWidth:+choice});return;}
  if(choice==='auto'){savePrefs({textWidthMode:'auto',textWidth:TEXT_WIDTH_DEFAULT});return;}
  if(choice==='fill'){savePrefs({textWidthMode:'fill'});return;}
  savePrefs({textWidthMode:'fixed',textWidth:+choice,readingColumns:1});
 };
 const style={'--reading-size':prefs.fontSize+'px','--reading-line':prefs.lineHeight,'--reading-margin':prefs.margin+'px','--reading-measure':paperWidth===null?'100%':paperWidth+'px','--reading-font':prefs.font==='sans'?'var(--ui-font)':'"Noto Serif SC",SimSun,serif','--epub-leaf-width':epubLeaf} as CSSProperties;
 return <div ref={readerRoot} className={`reader reader-refined theme-${prefs.theme}${panel?' has-panel':''}${focusReading?' is-immersive':''}${mobile?' is-mobile-reader':''}${chromeShown?' chrome-visible':' chrome-hidden'}${maximized?' is-maximized':''}`} style={style}>
  <header className="reader-header" aria-label={t("阅读工具栏")} onFocusCapture={()=>setChromeVisible(true)}>
   <div className="reader-back"><IconButton label={backLabel} onClick={()=>run(leave())}><ArrowLeft size={20}/></IconButton></div>
   <div className="reader-identity"><strong className="reader-title" title={book.title}>{book.title}</strong><span>{book.author||t("私人书库")}<span className="reader-format">{content.version.format.toUpperCase()}</span></span></div>
   <div className="reader-mode">{modes.length?<><div className="segmented" aria-label={t("阅读模式")}>{modes.map(([value,label])=><button key={value} className={mode===value?'selected':''} aria-pressed={mode===value} onClick={()=>changeMode(value)}>{t(label)}</button>)}</div><select className="reader-mode-select" aria-label={t("阅读模式")} value={mode} onChange={event=>changeMode(event.target.value)}>{modes.map(([value,label])=><option key={value} value={value}>{t(label)}</option>)}</select></>:<span className="reader-text-mode"><BookOpen size={16}/>{t("文字阅读")}</span>}</div>
   <nav className="reader-actions" aria-label={t("阅读操作")}><IconButton label={t("阅读导航")} onClick={()=>toggle('navigate')} active={panel==='navigate'}><List size={20}/></IconButton><IconButton label={t("添加书签")} onClick={()=>run(bookmark())}><Bookmark size={20}/></IconButton>{searchHome&&<IconButton label={t("返回原阅读位置")} onClick={returnToReading}><RotateCcw size={19}/></IconButton>}<IconButton label={t("本地朗读")} onClick={()=>toggle('listen')} active={panel==='listen'||speech.phase!=='idle'}><Volume2 size={20}/></IconButton><IconButton label={t("排版与背景")} onClick={()=>toggle('settings')} active={panel==='settings'}><Settings size={20}/></IconButton></nav>
   <div className="reader-view-actions">{!trial&&<ShelfReadingFinish book={book} shelf={shelfReading} leave={leave} finished={finished} onMarked={markFinished} saveFinished={()=>persistPosition(true,true)}/>}<IconButton label={maximized?t("还原阅读窗口"):t("最大化阅读窗口")} onClick={()=>run(toggleFullscreen())} active={maximized}>{maximized?<Minimize2 size={19}/>:<Maximize2 size={19}/>}</IconButton><button type="button" className={'icon-button'+(immersive?' active':'')} aria-label={immersive?t("退出沉浸阅读"):t("沉浸阅读")} title={immersive?t("退出沉浸阅读"):t("沉浸阅读")} aria-pressed={immersive} onClick={toggleImmersive}><Focus size={20}/></button></div>
  </header>
  {isEpub&&(publisher||epubFixed)?<div className="reader-scale-bar epub-layout-bar" role="group" aria-label={t("EPUB 版式")} onFocusCapture={()=>setChromeVisible(true)}>
   <span><BookOpen size={16} aria-hidden="true"/>{epubFixed?t("固定版式 · 随屏缩放"):epubLayout==='vertical'?t("出版排版 · 竖排"):t("出版排版")}</span>
   {epubSpreadControl}
   {!epubFixed&&<button type="button" className="reader-scale-reset" onClick={()=>{savePrefs({epubTypography:'custom'});setPanel('settings');}}>{t("调整文字")}</button>}
  </div>:!(isPdf&&mode==='original')&&<div className={'reader-scale-bar'+(isEpub?' epub-custom-scale':'')} role="group" aria-label={t("文字缩放与排版")} onFocusCapture={()=>setChromeVisible(true)}><span className="reader-scale-label">{t("文字缩放")}</span><button aria-label={t("缩小文字")} title={t("缩小文字")} disabled={(prefs.fontSize||20)<=TEXT_SIZE_MIN} onClick={()=>changeTextSize(-1)}>−</button><output className="reader-scale-value" aria-label={t("文字缩放比例")} aria-live="polite">{Math.round((prefs.fontSize||20)/TEXT_SIZE_DEFAULT*100)}%</output><button aria-label={t("放大文字")} title={t("放大文字")} disabled={(prefs.fontSize||20)>=TEXT_SIZE_MAX} onClick={()=>changeTextSize(1)}>+</button><button className="reader-scale-reset" aria-label={t("恢复默认文字大小")} disabled={prefs.fontSize===TEXT_SIZE_DEFAULT} onClick={()=>savePrefs({fontSize:TEXT_SIZE_DEFAULT})}>{t("恢复 100%")}</button><span className="reader-scale-pixels">{prefs.fontSize}px</span>{epubSpreadControl}
   {isText&&(isPdf||content.version.format==='epub'&&!trial)&&<button type="button" className="reader-original-figures"
    aria-label={isPdf?t("查看原页图表"):t("查看 EPUB 原书图表")} title={isPdf?t("查看原页图表"):t("查看 EPUB 原书图表")}
    onClick={()=>{if(isPdf){setPreviewZoom(1);setOriginalPreview(Math.max(1,Math.min(count,textLocation.anchor.section+1)));}else changeMode('epub');}}>
    <Image size={16} aria-hidden="true"/><span>{t("原图表")}</span>
   </button>}</div>}
  {pdfOriginal&&<div className="pdf-toolbar" role="group" aria-label={t("PDF 原页工具")} onFocusCapture={()=>setChromeVisible(true)}>
   <select className="epub-spread-select" aria-label={t("PDF 原页版式")} title={pdfLocationLabel} value={pdfSpread} onChange={event=>savePrefs({pdfSpread:event.target.value as PdfSpread})}>
    <option value="auto">{t("自动 ·")} {visiblePdf.first===visiblePdf.last?t("单页"):t("双页")}</option><option value="single">{t("单页")}</option><option value="double">{t("双页")}</option>
   </select>
   <button aria-pressed={(prefs.pdfFit??'auto')==='auto'} onClick={()=>{savePrefs({pdfFit:'auto'});setZoom(1);}}>{t("自动适配")}</button>
   <button aria-pressed={prefs.pdfFit==='width'} onClick={()=>{savePrefs({pdfFit:'width'});setZoom(1);}}>{t("适宽")}</button>
   <button aria-pressed={prefs.pdfFit==='page'} onClick={()=>{savePrefs({pdfFit:'page'});setZoom(1);}}>{t("整页")}</button>
   <button aria-pressed={!!prefs.pdfCrop} onClick={()=>savePrefs({pdfCrop:!prefs.pdfCrop})}>{t("裁白边")}</button><button aria-label={t("缩小")} onClick={()=>setZoom(value=>Math.max(.5,Math.round((value-.1)*10)/10))}>−</button>
   <button className="pdf-zoom-reset" aria-label={t("恢复 PDF 缩放")} title={t("恢复 PDF 缩放")} disabled={zoom===1} onClick={()=>setZoom(1)}>{Math.round(zoom*100)}%</button><button aria-label={t("放大")} onClick={()=>setZoom(value=>Math.min(3,Math.round((value+.1)*10)/10))}>+</button><span className="pdf-tool-divider"/>
   <button className={region?'selected':''} onClick={()=>setRegion(!region)}><ScanLine size={16}/>{region?t("退出框选"):t("区域笔记")}</button>{(localOcr||!offline&&administrative&&!canText)&&<button onClick={openOcr}>{t("识别文字")}</button>}
  </div>}
  <div className="reader-body">
   {bodyLoading&&!isText&&panel!=='navigate'&&<span className="sr-only" role="status">{t("正在载入正文…")}</span>}
   {trial&&<div className="web-trial-notice"><span role="status" title={content.access?.message}>{trialEndVisible?t("已到试读范围末尾"):t("当前为免费试读内容")}</span><button type="button" className="web-link" onClick={()=>setTrialDialog(true)}>{t("获取全书阅读")}</button></div>}
   {panel==='navigate'&&<ReaderNavigator tab={navTab} onTab={setNavTab} onClose={()=>setPanel('')} entries={navEntries} query={query} onQuery={clearHit} results={navMatches} activeIndex={activeMatch} searching={searching||!!content.summary_only&&!isEpub&&hasQuery&&!bodyError} searchError={searchError||!!content.summary_only&&!!bodyError} onMatch={jumpMatch} canReturn={!!searchHome} onReturn={returnToReading} notes={notes} onAddNote={()=>setEditor({kind:'book',quote:'',anchor:{}})} onJump={jump} onEdit={note=>offline?setEditor({kind:note.kind,quote:note.quote,anchor:note.anchor,editId:note.id,draft:note.note}):go('/notes?note='+note.id)}/>}
   <div className="reading-stage">
      <main ref={viewport} className={'reading-viewport '+(isText?'is-text-pages':isEpub?'is-epub':isPdf&&mode==='original'?'is-pdf'+(zoom>1?' can-pan':''):'')} aria-label={t("阅读正文")} tabIndex={0} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={event=>gesture.current.cancel('pointer',event.pointerId)} onClick={nativeClick} onScroll={queueSave}>
     {content.version.error&&<p className="error">{content.version.error}{t("；可尝试阅读原页。")}</p>}
      {isEpub?<Suspense fallback={<Loading/>}><EpubPage ref={epub} paperWidth={epubPaperWidth} versionId={versionId} localFile={localFile} section={section} target={epubTarget} prefs={prefs} columns={epubColumns} notes={pageNotes} canSwipe={canSwipe} onLayout={setEpubLayout} onSpread={setEpubShowingSpread} onSelection={(quote,anchor,clear)=>showPassage({quote,anchor},clear)} onBlankTap={()=>setSelection(null)} onLocation={(index,cfi,progress,toc,atEnd)=>{setEpubAtEnd(atEnd);setEpubScreen(cfi||String(index));setSection(index);setEpubToc(toc);epubCfi.current=cfi;epubSection.current=index;if(progress!==undefined)setEpubFraction(progress);lastActivity.current=Date.now();queueSave();}} onInteraction={()=>{lastActivity.current=Date.now();}} onGesture={handleGesture} onKey={event=>actions.current.shortcut(event)}/></Suspense>:isPdf&&mode==='original'?<>
      <Suspense fallback={<Loading/>}><PdfPage key={versionId+':'+trial} versionId={versionId} localFile={localFile} page={section+1} total={count} zoom={zoom} fit={prefs.pdfFit} spread={pdfSpread} canSpread={canPdfSpread} mobile={mobile} crop={prefs.pdfCrop} region={region} notes={pageNotes}
       onLayout={pages=>setPdfVisible({...pages,section})}
       onReady={pages=>requestAnimationFrame(()=>{if(current.current.mode!=='original'||current.current.section!==section||current.current.zoom!==zoom)return;restorePosition();setRenderedPdf({...pages,section,zoom});})}
       onRegion={(rect,page)=>{setRegion(false);setEditor({kind:'region',quote:'原第 '+page+' 页区域',anchor:{section:page-1,rect}});}}/></Suspense>
     </>:content.summary_only?(bodyError?<div role="alert" className="error">{bodyError} <button type="button" onClick={()=>void loadBody().catch(()=>{})}>{t("重新加载")}</button></div>:<Loading/>):<TextPages ref={textPages} format={content.version.format} outline={content.outline} onOutline={setTextOutline} sections={content.sections} title={book.title} pdf={!!isPdf} figures={pdfFigures} onFigure={(figure,failed)=>{if(failed){setPreviewZoom(1);setOriginalPreview(figure.section+1);}else{setFigureZoom(1);setFigurePreview(figure);}}} prefs={prefs} notes={pageNotes} search={textHit} allowSpread={wideSpread} initial={textTarget.current} suspended={mobile&&pageEditing} indexStore={indexStore} onIndexProgress={setLayoutPercent} onLocation={location=>{textTarget.current=location.anchor;setTextLocation(location);setSection(location.anchor.section);restore.current=null;queueSave();}}/>}
    </main>
    {speech.follow&&speech.focus&&speech.focus.key===surfaceKey&&<SpeechFocusHighlight focus={speech.focus} paused={speech.phase==='paused'} surface={getSpeechSurface}/>}
    {!region&&!panel&&!selection&&<><button className="reader-edge reader-edge-previous" aria-label={t("向前翻页")} disabled={previousDisabled} onClick={()=>turn(-1)}><ChevronLeft size={22}/></button><button className="reader-edge reader-edge-next" aria-label={t("向后翻页")} disabled={nextDisabled} onClick={()=>turn(1)}><ChevronRight size={22}/></button></>}
   </div>
   {panel==='listen'&&<ReaderSpeechPanel speech={speech} onClose={()=>setPanel('')} canRead={!!readingAudioKey&&!(pdfOriginal&&content.summary_only)} selection={selection?.quote} surfaceKey={surfaceKey} paragraphs={getSpeechParagraphs} onStartParagraph={startParagraph}/>}
   {panel==='settings'&&<aside className="reader-panel settings-panel" aria-label={t("阅读设置")}><div className="section-heading"><h2>{t("排版与背景")}</h2><IconButton label={t("关闭设置")} onClick={()=>setPanel('')}><X size={18}/></IconButton></div>
    {isEpub?<>
     <fieldset className="reader-layout-picker">
      <legend>{t("书籍排版")}</legend>
      {epubFixed?<p>{t("本书使用固定版式。图片和文字按原页呈现，随阅读窗口缩放。")}</p>:<>
       <div className="reader-layout-choices">
        {([['publisher',t("出版排版")],['custom',t("自定义")]] as const).map(([value,label])=><label key={value}><input type="radio" name="epub-typography" checked={(prefs.epubTypography??'publisher')===value} onChange={()=>savePrefs({epubTypography:value})}/><span>{label}</span></label>)}
       </div>
       <p>{publisher?t("使用原书的字体、段落样式与插图布局。"):t("按你的偏好调整正文字号、字体和行距。")}</p>
      </>}
     </fieldset>
     {!epubFixed&&<fieldset className="reader-layout-picker">
      <legend>{t("每屏页数")}</legend>
      <div className="reader-layout-choices is-three">
       {([['auto',t("自动")],['single',t("单页")],['double',t("双页")]] as const).map(([value,label])=><label key={value}><input type="radio" name="epub-spread" checked={(prefs.epubSpread??'auto')===value} onChange={()=>savePrefs({epubSpread:value})}/><span>{label}</span></label>)}
      </div>
      <p>{epubLayout==='vertical'?t("竖排书籍以单页显示。"):prefs.epubSpread==='single'?t("已固定使用单页。"):epubColumns===1?t("当前阅读区以单页显示；选择会保存，空间足够时可双页。"):t("自动模式随阅读区宽度切换。独立章首页和只剩一页的章尾会居中。")}</p>
     </fieldset>}
    </>:<fieldset className="reader-layout-picker">
     <legend>{t("宽屏排版")}</legend>
     {pdfOriginal?<>
      <label>{t("原页版式")}<select value={pdfSpread} onChange={event=>savePrefs({pdfSpread:event.target.value as PdfSpread})}>
       <option value="auto">{t("自动")}</option><option value="single">{t("单页")}</option><option value="double">{t("双页")}</option>
      </select></label>
      <p>{t("宽屏并排显示两张原页。封面、横向大图和落单尾页单独显示；放大后暂用单页。")}</p>
      <button type="button" onClick={()=>changeMode('text')}>{t("切换到文字重排")}</button>
     </>:isPdf?<>
      <div className="reader-layout-choices is-three">
       {([['auto',t("自动")],['single',t("单栏")],['double',t("双栏")]] as const).map(([value,label])=><label key={value}><input type="radio" name="pdf-text-spread" checked={pdfTextSpread===value} onChange={()=>savePrefs({pdfTextSpread:value,...(value==='double'&&prefs.textWidthMode==='fixed'?{textWidthMode:'auto' as const}:{})})}/><span>{label}</span></label>)}
      </div>
      <p>{t("文字重排当前使用")}{wideSpread?t("双栏"):t("单栏")}{t("。宽屏且每栏有足够空间时，自动并排。")}</p>
     </>:<>
      <div className="reader-layout-choices">
       {([1,2] as const).map(columns=><label key={columns}><input type="radio" name="reader-layout-columns" value={columns} checked={(prefs.readingColumns??1)===columns}
        onChange={()=>savePrefs({readingColumns:columns,...(columns===2&&prefs.textWidthMode==='fixed'?{textWidthMode:'auto' as const}:{})})}/><span>{columns===1?t("单栏"):t("双栏")}</span></label>)}
      </div>
      <p>{!wideReadingWidth(stageWidth,prefs.fontSize,prefs.margin)?t("当前阅读区较窄，先以单栏显示；空间足够时会自动使用已选的双栏。"):t("双栏按屏翻页。")}</p>
     </>}
    </fieldset>}
    <label className="reader-toggle reader-keep-screen">
     <span><Sun size={18} aria-hidden="true"/>{t("保持屏幕常亮")}</span><input type="checkbox" checked={keepReadingAwake} disabled={!wakeSupported} onChange={toggleWake}/>
    </label>
    {!wakeSupported?<p className="muted fine reader-wake-help">{t("当前浏览器不支持常亮，可试用手机 App 或通过 HTTPS 打开。")}</p>:
     keepReadingAwake&&<p className="muted fine reader-wake-help" role="status">{awake?t("仅在前台阅读时保持常亮。"):t("正在申请常亮，系统可能限制此功能。")}</p>}
    <fieldset className="reader-theme-picker"><legend>{t("书页背景")}</legend>{[['light',t("浅色")],['warm',t("暖纸")],['dark',t("夜间")]].map(([value,label])=><button key={value} className={'theme-swatch swatch-'+value+(prefs.theme===value?' active':'')} aria-pressed={prefs.theme===value} onClick={()=>savePrefs({theme:value})}><span>{prefs.theme===value?<Check size={18}/>:<BookOpen size={18}/>}</span>{label}</button>)}</fieldset>
    {isEpub&&(publisher||epubFixed)&&<p className="muted fine reader-wake-help">{epubFixed?t("背景设置只更改阅读界面；书页保留原色。"):t("出版排版保留书中指定的纸色。要将正文切换为夜间配色，请使用自定义排版。")}</p>}
    {(!isEpub||!epubFixed)&&(mode!=='original'||!isPdf)?<>{(!isEpub||!publisher)&&<><label>{t("字体")}<select value={prefs.font} onChange={event=>savePrefs({font:event.target.value})}><option value="serif">{t("宋体")}</option><option value="sans">{t("无衬线")}</option></select></label><label>{t("字号")} <span>{prefs.fontSize}px</span><input aria-label={t("正文字号")} type="range" min={TEXT_SIZE_MIN} max={TEXT_SIZE_MAX} value={prefs.fontSize} onChange={event=>savePrefs({fontSize:+event.target.value})}/></label><label>{t("行距")} <span>{prefs.lineHeight}</span><input aria-label={t("正文行距")} type="range" min="1.3" max="2.4" step="0.1" value={prefs.lineHeight} onChange={event=>savePrefs({lineHeight:+event.target.value})}/></label></>}<label>{t("页边距")} <span>{prefs.margin}px</span><input aria-label={t("正文页边距")} type="range" min="16" max="80" value={prefs.margin} onChange={event=>savePrefs({margin:+event.target.value})}/></label>{!mobile&&isEpub&&<label>{t("书页宽度")}<select aria-label={t("书页宽度")} value={prefs.epubWidth??'auto'} onChange={event=>savePrefs({epubWidth:event.target.value as EpubWidth})}>
     <option value="auto">{t("自适应（默认）")}</option><option value="compact">{t("紧凑")}</option><option value="fill">{t("铺满阅读区")}</option>
    </select><small>{t("宽屏自动加宽双页。铺满会进一步减少两边留白。")}</small></label>}{!mobile&&!isEpub&&<label>{t("阅读宽度")}<select aria-label={t("阅读宽度")} value={widthChoice} onChange={event=>changeWidth(event.target.value)}>
     {!offline&&<option value="auto">{isEpub&&publisher?t("自动（默认）"):t("随字号（默认）")}</option>}
     {![640,800,1040].includes(prefs.textWidth??TEXT_WIDTH_DEFAULT)&&(offline||prefs.textWidthMode==='fixed')&&<option value={prefs.textWidth}>{t("固定 ·")} {prefs.textWidth}px</option>}
     <option value="640">{t("紧凑 · 640px")}</option><option value="800">{t("舒适 · 800px")}</option><option value="1040">{t("宽屏 · 1040px")}</option>
     {!offline&&<option value="fill">{t("铺满阅读区")}</option>}
    </select>{!offline&&(!isEpub||!publisher)&&<small>{t("放大文字时，正文栏会随字号扩展，最多占满可用空间。")}</small>}</label>}</>:!isEpub&&<p className="muted fine">{t("原页使用缩放；切换文字重排后可调整字体与行距。")}</p>}
    <label className="reader-toggle"><span>{t("点击左右两侧翻页")}</span><input type="checkbox" checked={prefs.tapToTurn!==false} onChange={event=>savePrefs({tapToTurn:event.target.checked})}/></label><label className="reader-toggle"><span>{t("左右滑动翻页")}</span><input type="checkbox" checked={prefs.swipeToTurn!==false} onChange={event=>savePrefs({swipeToTurn:event.target.checked})}/></label><label>{t("静读计时暂停")}<select value={prefs.idle} onChange={event=>savePrefs({idle:+event.target.value})}><option value="2">{t("2 分钟无操作")}</option><option value="5">{t("5 分钟无操作")}</option><option value="10">{t("10 分钟无操作")}</option></select></label>
    <details className="reader-shortcuts"><summary>{t("阅读操作与快捷键")}</summary><p>{t("点击两侧或左右滑动翻页；全屏和沉浸时点击中间显示工具栏。选文、长按、双指缩放不会触发翻页，PDF 原页放大后优先平移。")}</p><dl><dt>{t("上一屏 / 下一屏")}</dt><dd>{t("← / → 或 Page Up / Down")}</dd><dt>{t("下一屏 / 上一屏")}</dt><dd>{t("空格 / Shift + 空格")}</dd><dt>{t("最大化 / 沉浸")}</dt><dd>F / I</dd><dt>{t("退出面板或沉浸")}</dt><dd>Esc</dd></dl></details>
    <button onClick={()=>go('/book/'+book.id)}>{t("本书资料与阅读统计")}</button><button className="text-button" onClick={()=>savePrefs(defaults)}>{t("恢复默认设置")}</button>
   </aside>}
  </div>
  <footer className="reader-footer" aria-label={t("阅读进度与翻页")} onFocusCapture={()=>setChromeVisible(true)}><div className="reader-progress-row"><span className="reader-location-label">{isText?(isPdf?t("文字阅读"):selected?.title||t("正文")):isPdf?pdfLocationLabel:selected?.title||t("正文")}</span><input aria-label={t("快速跳转阅读进度")} disabled={isText&&textLocation.pending} type="range" min="0" max="100" step="0.1" value={Math.max(0,Math.min(100,fraction*100))} onChange={event=>seek(+event.target.value)}/><span className="reader-percent">{isText&&textLocation.pending?<span className="pagination-updating" aria-label={t("文字重排 ")+layoutPercent+'%'} title={t("文字重排进度")}>{layoutPercent}%</span>:(trial?t("试读 "):'')+Math.round(fraction*100)+'%'}</span></div><div className="reader-footer-row"><span className="reader-tap-hint">{prefs.tapToTurn!==false?t("点击两侧或左右滑动翻页"):t("左右滑动或方向键翻页")}</span><div className="reader-pagination"><button className="icon-button" aria-label={t("上一页")} disabled={previousDisabled} onClick={()=>turn(-1)}><ChevronLeft size={20}/></button><ReaderPageJump key={mode} page={isText?(textLocation.referencePage??0)+1:section+1} total={isText?textLocation.referencePages??1:count} unit={isText||isPdf?t("页"):t("节")} pending={isText&&textLocation.referencePages===undefined} reference={isText} onEditing={mobile&&isText?setPageEditing:undefined} onJump={index=>{lastActivity.current=Date.now();if(isText)textPages.current?.page(index);else goSection(index);}}/><button className="icon-button" aria-label={t("下一页")} disabled={nextDisabled} onClick={()=>turn(1)}><ChevronRight size={20}/></button></div><span className="sync-state">{sync||t("阅读位置自动保存")}</span></div></footer>
  {focusReading&&!chromeShown&&!mobile&&!maximized&&<><button className="reader-restore-chrome" aria-label={t("显示阅读工具栏")} onClick={()=>setChromeVisible(true)}><PanelTop size={20}/><span>{t("工具栏")}</span></button><div className="reader-immersive-progress" role="progressbar" aria-label={t("沉浸阅读进度")} aria-valuenow={Math.round(fraction*100)} aria-valuemin={0} aria-valuemax={100}><span style={{width:Math.max(0,Math.min(100,fraction*100))+'%'}}/></div></>}
  {trial&&trialDialog&&<ReaderTrialDialog ended={trialEndVisible} onClose={()=>setTrialDialog(false)} onRefresh={()=>void leave(()=>location.reload())}/>}
  {figurePreview&&<Dialog title={t('原书图表 · 第 {page} 页',{page:figurePreview.section+1})} className="reader-figure-preview" onClose={()=>setFigurePreview(undefined)}>
   <div className="reader-preview-controls" role="group" aria-label={t('原页预览操作')}>
    <button type="button" aria-label={t('缩小')} disabled={figureZoom<=1} onClick={()=>setFigureZoom(n=>Math.max(1,n-.5))}>−</button>
    <button type="button" aria-label={t('放大')} disabled={figureZoom>=3} onClick={()=>setFigureZoom(n=>Math.min(3,n+.5))}>+</button>
    <button type="button" onClick={()=>{setPreviewZoom(1);setOriginalPreview(figurePreview.section+1);setFigurePreview(undefined);}}>{t('查看完整原页')}</button>
   </div>
   <div className="reader-figure-scroll"><img src={figurePreview.src} alt={t('原书图表 · 第 {page} 页',{page:figurePreview.section+1})} style={{width:figureZoom*100+'%'}}/></div>
  </Dialog>}
  {originalPreview!==null&&<Dialog title={`原第 ${originalPreview} 页 · 原书图表`} className="reader-original-preview" onClose={()=>setOriginalPreview(null)}>
   <div className="reader-preview-controls" role="group" aria-label={t("原页预览操作")}>
    <button className="icon-button" aria-label={t("上一原页")} disabled={originalPreview<=1} onClick={()=>setOriginalPreview(value=>Math.max(1,(value??1)-1))}><ChevronLeft size={18}/></button>
    <button className="icon-button" aria-label={t("下一原页")} disabled={originalPreview>=count} onClick={()=>setOriginalPreview(value=>Math.min(count,(value??1)+1))}><ChevronRight size={18}/></button>
    <button aria-label={t("缩小原页")} disabled={previewZoom<=1} onClick={()=>setPreviewZoom(value=>Math.max(1,value-.25))}>−</button>
    <button aria-label={t("放大原页")} disabled={previewZoom>=2.5} onClick={()=>setPreviewZoom(value=>Math.min(2.5,value+.25))}>+</button>
   </div>
   <div className="reader-preview-page"><Suspense fallback={<Loading/>}>
    <PdfPage versionId={versionId} localFile={localFile} page={originalPreview} total={count} zoom={previewZoom} fit="width" notes={[]} region={false} onRegion={()=>{}}/>
   </Suspense></div>
  </Dialog>}
  {selection&&!editor&&<div className="selection-toolbar reader-passage-toolbar" role="group" aria-label={t("选文操作")}>
   <div className="reader-passage-status" role="status"><Highlighter size={15} aria-hidden="true"/>
    {selection.status==='saved'?t("已标为重点"):selection.status==='saving'?t("正在保存高亮…"):t("暂未保存高亮")}
    {selection.status==='error'&&<button className="text-button" onClick={()=>commitHighlight(selection)}>{t("重试")}</button>}
   </div>
   <div className="reader-passage-actions">
    <button onClick={()=>setEditor({...selection,kind:'highlight',intent:'remark',draft:savedHighlight(selection.key)?.note??''})}><MessageSquare size={16} aria-hidden="true"/>{t("写备注")}</button>
    <button onClick={()=>setEditor({...selection,kind:'annotation',intent:'note'})}><NotebookPen size={16} aria-hidden="true"/>{t("添加笔记")}</button>
    <IconButton label={t("复制选中文字")} onClick={()=>run(copyPassage(selection.quote).then(()=>notify('已复制')))}><Copy size={17} aria-hidden="true"/></IconButton>
    <IconButton label={t("关闭选文菜单")} onClick={()=>setSelection(null)}><X size={18} aria-hidden="true"/></IconButton>
   </div>
  </div>}
  {ocrDialog&&<Dialog title={localOcr?t("离线识别文字"):t("识别文字范围")} onClose={()=>setOcrDialog(false)}><form onSubmit={async event=>{
   event.preventDefault();
   if(ocrRunning.current)return;
   const form=new FormData(event.currentTarget),start=Number(form.get('start')),end=Number(form.get('end'));
   setOcrError('');
   try{
    if(localOcr){
     ocrRunning.current=true;setOcrProgress('正在准备页面…');
     const updated=await localOcr({start,end,onProgress:setOcrProgress});
     setContent(updated);
     setOcrReady(updated.sections.findIndex((item,i)=>i>=start-1&&i<end&&!!item.text.trim()));
    }else await api('/jobs','POST',{type:'ocr',version_id:versionId,start_page:start,end_page:end});
    if(!localOcr){setOcrDialog(false);notify('已加入文字识别任务，可继续阅读原页');}
   }catch(error){setOcrError((error as Error).message);}
   finally{ocrRunning.current=false;setOcrProgress('');}
  }}><div className="form-grid"><label>{t("开始页码")}<input name="start" type="number" min="1" max={count} defaultValue={section+1} disabled={!!ocrProgress} required/></label><label>{t("结束页码")}<input name="end" type="number" min="1" max={count} defaultValue={count} disabled={!!ocrProgress} required/></label></div>
  <p className="muted">{localOcr?t("在手机上逐页识别简体中文和英文。可关闭窗口继续阅读原页，识别结果保存在本机。"):t("按 PDF 文件页序识别，原文件保持不变。")}</p>
  {ocrProgress&&<p role="status">{ocrProgress}</p>}{ocrError&&<p className="error" role="alert">{ocrError}</p>}
  {ocrReady===null?<button className="primary" disabled={!!ocrProgress}>{localOcr?t("开始识别"):t("加入识别队列")}</button>:
   <><p role="status">{t("识别完成，结果已保存在本机。")}</p><button type="button" className="primary" onClick={()=>{
    setOcrDialog(false);changeMode('text');textTarget.current={section:Math.max(0,ocrReady),paragraph:0,offset:0};
   }}>{t("阅读识别文字")}</button></>}</form></Dialog>}
  {editor&&<Dialog title={editor.intent==='remark'?t("写备注"):editor.intent==='note'?t("添加笔记"):editor.editId?t("编辑笔记"):editor.kind==='book'?t("整书备注"):t("添加注释")}
   onClose={async()=>{if(!editorRequest.current&&await askConfirm('放弃未保存的内容？'))setEditor(null);}}>
   <form onSubmit={event=>{event.preventDefault();const text=String(new FormData(event.currentTarget).get('note')||'').trim();
    if(text)run(saveEditor(editor,text));else notify('请输入内容。');}}>
    {editor.quote&&<blockquote>{editor.quote}</blockquote>}
    <label>{editor.intent==='remark'?t("我的备注"):t("我的想法")}<textarea name="note" required rows={6} maxLength={100000} defaultValue={editor.draft??''} autoFocus/></label>
    <button className="primary" type="submit" disabled={editorSaving}>{editorSaving?t("保存中…"):editor.intent==='remark'?t("保存备注"):editor.intent==='note'||editor.editId?t("保存笔记"):t("保存注释")}</button>
   </form>
  </Dialog>}
 </div>;
}
