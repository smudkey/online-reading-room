import {useLayoutEffect,useRef,useState} from 'react';
import {speechRectangles,type SpeechSurface} from './readerSpeechText';
import type {SpeechFocus} from './readingSpeechSession';

type Props={focus:SpeechFocus;paused:boolean;surface:()=>SpeechSurface|undefined};

export default function SpeechFocusHighlight({focus,paused,surface}:Props){
 const layer=useRef<HTMLDivElement>(null),inputs=useRef({focus,surface});inputs.current={focus,surface};
 const [rectangles,setRectangles]=useState<ReturnType<typeof speechRectangles>>([]);
 const repaint=useRef(()=>{});
 useLayoutEffect(()=>{
  const element=layer.current,stage=element?.parentElement;
  if(!element||!stage)return;
  let frame=0,live=true;
  const paint=()=>{
   if(!live||!element.isConnected)return;
   const source=inputs.current.surface();
   const next=source?speechRectangles(source,inputs.current.focus,element.getBoundingClientRect()):[];
   setRectangles(next);
  };
  const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(paint);};
  repaint.current=schedule;
  const observed=new ResizeObserver(schedule);
  observed.observe(stage);
  const viewport=stage.querySelector('.reading-viewport');
  const changes=new MutationObserver(schedule);
  if(viewport){const article=viewport.querySelector('.text-page-visible');if(article)changes.observe(article,{childList:true,subtree:true});}
  viewport?.addEventListener('scroll',schedule,{passive:true});
  window.addEventListener('resize',schedule,{passive:true});
  schedule();
  return()=>{live=false;cancelAnimationFrame(frame);observed.disconnect();changes.disconnect();viewport?.removeEventListener('scroll',schedule);window.removeEventListener('resize',schedule);};
 },[]);
 useLayoutEffect(()=>{repaint.current();},[focus.key,focus.start,focus.end]);
 return <div ref={layer} className="reader-speech-follow" data-paused={paused?'true':undefined} aria-hidden="true">
  {rectangles.map(({left,top,width,height},index)=><span key={index} style={{left,top,width,height}}/>)}
 </div>;
}
