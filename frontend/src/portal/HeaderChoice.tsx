import {useEffect,useRef,type KeyboardEvent,type ReactNode} from 'react';
import {Check} from 'lucide-react';

type Choice<T extends string>={value:T;label:string;lang?:string;swatch?:string};

export default function HeaderChoice<T extends string>({label,icon,shortLabel,mobile=false,options,value,onChoose}:{
 label:string;icon:ReactNode;shortLabel?:string;mobile?:boolean;options:readonly Choice<T>[];value:T;onChoose:(next:T)=>void;
}){
 const disclosure=useRef<HTMLDetailsElement>(null),trigger=useRef<HTMLElement>(null);
 useEffect(()=>{
  const outside=(event:PointerEvent)=>{
   const details=disclosure.current;
   if(details?.open&&event.target instanceof Node&&!details.contains(event.target))details.open=false;
  };
  window.addEventListener('pointerdown',outside);
  return()=>window.removeEventListener('pointerdown',outside);
 },[]);
 const close=()=>{if(disclosure.current)disclosure.current.open=false;trigger.current?.focus({preventScroll:true});};
 const navigate=(event:KeyboardEvent)=>{
  const details=disclosure.current;
  if(!details)return;
  if(event.key==='Escape'&&details.open){event.preventDefault();event.stopPropagation();close();return;}
  if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
  if(!details.open){
   if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return;
   details.open=true;
  }
  const options=Array.from(details.querySelectorAll<HTMLButtonElement>('.rr-picker-option'));
  if(!options.length)return;
  event.preventDefault();
  const current=options.indexOf(document.activeElement as HTMLButtonElement);
  const next=event.key==='Home'?0:event.key==='End'?options.length-1:
   current<0?(event.key==='ArrowUp'?options.length-1:0):(current+(event.key==='ArrowDown'?1:-1)+options.length)%options.length;
  options[next]?.focus({preventScroll:true});
 };
 return <details className={'rr-header-picker'+(mobile?' rr-picker-mobile':' rr-picker-desktop')} ref={disclosure} onKeyDown={navigate}
  onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))event.currentTarget.open=false;}}>
  <summary className="rr-picker-trigger" aria-label={label} title={label} ref={trigger}>
   {icon}{(mobile||shortLabel)&&<span>{mobile?label:shortLabel}</span>}
  </summary>
  <ul className="rr-picker-options" aria-label={label}>
   {options.map(option=><li key={option.value}>
    <button className="rr-picker-option" type="button" lang={option.lang} aria-pressed={option.value===value} onClick={()=>{onChoose(option.value);close();}}>
     {option.swatch&&<span className="rr-picker-swatch" data-swatch={option.swatch} aria-hidden="true"/>}
     <span>{option.label}</span>{option.value===value&&<Check size={16} aria-hidden="true"/>}
    </button>
   </li>)}
  </ul>
 </details>;
}
