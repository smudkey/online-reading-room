import {useSitePreferences} from './sitePreferences';
import {useState} from 'react';
import {BookCheck} from 'lucide-react';
import {api,type Book} from './api';
import {Dialog,IconButton} from './components';

export type ShelfReading={name:string;next?:{title:string;position:number;open:()=>void}};

export default function ShelfReadingFinish({book,shelf,leave,finished,onMarked,saveFinished}:{book:Book;shelf?:ShelfReading;leave:(open:()=>void)=>Promise<void>;finished:boolean;onMarked:()=>void;saveFinished?:()=>Promise<void>}){
 const {t}=useSitePreferences();
 const [open,setOpen]=useState(false),[pending,setPending]=useState(false),[error,setError]=useState('');
 const close=()=>{if(!pending){setError('');setOpen(false);}};
 const mark=async()=>{
  if(pending)return;setPending(true);setError('');
  try{if(saveFinished)await saveFinished();else {await api('/books/'+book.id,'PATCH',{status:'finished'});onMarked();}}
  catch(error){setError((error as Error).message);}
  finally{setPending(false);}
 };
 return <><IconButton label={shelf?t("阅读完成与下一本"):t("阅读完成")} onClick={()=>setOpen(true)} active={finished}><BookCheck size={19}/></IconButton>{open&&<Dialog className="shelf-finish-dialog" title={finished?t("本书已读"):t("完成本书")} onClose={close}>
  <p>《{book.title}》</p>
  {!finished?<><p className="muted">{shelf?`标为已读后，会显示「${shelf.name}」中排在本书之后、尚未读完的下一本。`:t("已读状态会显示在书库与书单中，阅读位置仍会保留。")}</p><div className="row wrap"><button type="button" onClick={close} disabled={pending}>{t("继续读本书")}</button><button type="button" className="primary" disabled={pending} onClick={()=>void mark()}>{pending?t("正在保存…"):t("标为已读")}</button></div></>:<>
   {shelf?.next?<><p className="muted">「{shelf.name}{t("」下一本 · 第")} {shelf.next.position} {t("本")}</p><p className="shelf-next-title">《{shelf.next.title}》</p></>:shelf?<p className="muted">「{shelf.name}{t("」中排在本书之后的图书已读完，或暂无下一本。")}</p>:null}
   <div className="row wrap"><button type="button" disabled={pending} onClick={close}>{t("留在本书")}</button>{shelf?.next&&<button type="button" className="primary" disabled={pending} onClick={()=>{setPending(true);void leave(shelf.next!.open).catch(error=>{setError((error as Error).message);setPending(false);});}}>{t("阅读下一本")}</button>}</div>
  </>}
  {error&&<p role="alert" className="error">{error}</p>}
 </Dialog>}</>;
}
