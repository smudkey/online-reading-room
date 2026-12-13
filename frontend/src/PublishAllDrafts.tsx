import {useState} from 'react';
import {api,notify} from './api';
import {Dialog,Loading} from './components';
import {RequestError} from './request';
import {useVipResource} from './useVipResource';

type Preview={total:number;free:number;vip:number;limited:number;blocked_count:number;blocked:string[];snapshot:string};
const endpoint='/admin/books/publication-all';

export default function PublishAllDrafts({onClose,onPublished}:{onClose:()=>void;onPublished:()=>void}){
 const preview=useVipResource<Preview>(endpoint,0);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[stale,setStale]=useState(false);
 const current=preview.data;
 const publish=async()=>{
  if(!current?.total||current.blocked_count||preview.loading||preview.error||stale||busy)return;
  setBusy(true);setError('');
  try{
   const result=await api<{published:number}>(endpoint,'POST',{snapshot:current.snapshot});
   notify('已发布全部 '+result.published+' 本草稿。');onPublished();
  }catch(e){setError((e as Error).message);setStale(e instanceof RequestError&&e.status===409);}
  finally{setBusy(false);}
 };
 const refresh=async()=>{setError('');await preview.refresh();setStale(false);};
 return <Dialog title="发布全部草稿" className="rr-publication-dialog" onClose={()=>{if(!busy)onClose();}}>
  <p>将按各书现有的阅读和试读权限发布整个草稿箱。请确认已经核对所有图书的在线展示与传播授权。</p>
  {preview.loading&&!current?<Loading/>:current&&<>
   <p role="status">共 {current.total} 本 · 免费 {current.free} 本{current.limited>0?'（含限时免费 '+current.limited+' 本）':''} · VIP {current.vip} 本</p>
   {current.blocked_count>0&&<><p className="error" role="alert">{current.blocked_count} 本缺少书名或可读文件，补齐后才能全部发布。</p>
    <ul>{current.blocked.map((title,index)=><li key={index}>{title}</li>)}</ul>
    {current.blocked_count>current.blocked.length&&<p>另有 {current.blocked_count-current.blocked.length} 本，请在「需检查」中查看。</p>}</>}
  </>}
  {(preview.error||error)&&<p className="error" role="alert">{error||preview.error}</p>}
  <div className="row wrap">
   <button type="button" className="rr-button" disabled={busy} onClick={onClose}>返回</button>
   {(preview.error||stale)&&<button type="button" className="rr-button" disabled={busy||preview.loading} onClick={()=>void refresh()}>重新核对草稿</button>}
   <button type="button" className="rr-button rr-primary" disabled={busy||preview.loading||!!preview.error||stale||!current?.total||!!current.blocked_count}
    onClick={()=>void publish()}>{busy?'正在发布…':'确认发布全部 '+(current?.total??0)+' 本'}</button>
  </div>
 </Dialog>;
}
