import {useEffect,useRef} from 'react';
import type {Book} from './api';

export function usePromotionRefresh(books:Book[],reload:()=>void|Promise<void>){
 const current=useRef(reload);
 current.current=reload;
 let deadline=Infinity;
 for(const book of books){
  if(book.removed||book.access?.mode!=='free'||!book.access.free_until)continue;
  const end=Date.parse(book.access.free_until);
  if(Number.isFinite(end))deadline=Math.min(deadline,end);
 }
 useEffect(()=>{
  if(!Number.isFinite(deadline))return;
  let timer:ReturnType<typeof setTimeout>;
  const refresh=()=>{
   const delay=deadline-Date.now()+250;
   if(delay<=0)void current.current();
   else timer=setTimeout(refresh,Math.min(delay,2_147_000_000));
  };
  refresh();
  return()=>clearTimeout(timer);
 },[deadline]);
}
