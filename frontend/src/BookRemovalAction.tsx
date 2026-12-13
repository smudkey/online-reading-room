import {useState} from 'react';
import {ArchiveRestore,Trash2} from 'lucide-react';
import {api,askConfirm,notify} from './api';

export default function BookRemovalAction({ids,removed=false,onDone}:{ids:string[];removed?:boolean;onDone:()=>void}){
 const [busy,setBusy]=useState(false);
 const label=removed?'恢复到书库':'移出书库';
 const change=async()=>{
  const message=removed?`将这 ${ids.length} 本图书恢复到书库？`:`将这 ${ids.length} 本图书移出书库？原文件、笔记和阅读记录保留，重新扫描也不会自动加回。可在“已移出”中恢复。`;
  if(!await askConfirm(message))return;
  setBusy(true);
  try{await api('/books/'+(removed?'restore':'remove'),'POST',{book_ids:ids});onDone();notify(removed?'已恢复到书库':'已移出书库，原文件与阅读记录保留');}
  catch(e){notify((e as Error).message);}
  finally{setBusy(false);}
 };
 return <button disabled={busy||ids.length===0} onClick={()=>void change()}>{removed?<ArchiveRestore size={16}/>:<Trash2 size={16}/>} {busy?'正在保存…':label}</button>;
}
