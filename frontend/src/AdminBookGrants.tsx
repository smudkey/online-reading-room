import {useState,type FormEvent} from 'react';
import {api,askConfirm,notify,type Book} from './api';
import {Dialog,Loading} from './components';
import {useVipResource} from './useVipResource';

type ReaderChoice={user_id:string;username:string;email:string};
type Grant=ReaderChoice&{granted_at:string;status:string};

export default function AdminBookGrants({book,onClose}:{book:Book;onClose:()=>void}){
 const route='/admin/books/'+encodeURIComponent(book.id);
 const grants=useVipResource<Grant[]>(route+'/grants',0);
 const [query,setQuery]=useState(''),[results,setResults]=useState<ReaderChoice[]>();
 const [selected,setSelected]=useState(''),[busy,setBusy]=useState(''),[error,setError]=useState('');
 const search=async(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  if(busy||query.trim().length<2)return;
  setBusy('search');setError('');setResults(undefined);setSelected('');
  try{setResults(await api<ReaderChoice[]>(route+'/grant-candidates?'+new URLSearchParams({q:query.trim()})));}
  catch(e){setError((e as Error).message);}
  finally{setBusy('');}
 };
 const change=async(user:ReaderChoice,grant:boolean)=>{
  if(busy)return;
  setBusy(grant?'grant':'revoke');setError('');
  try{
   if(!grant&&!await askConfirm('撤回 '+user.username+' 的本书授权？读者已有的 VIP 权益不受影响。'))return;
   await api(route+'/grants/'+encodeURIComponent(user.user_id),grant?'PUT':'DELETE');
   setResults(items=>items?.filter(item=>item.user_id!==user.user_id));setSelected('');
   await grants.refresh();
   notify(grant?'已授权阅读本书全文。':'已撤回本书授权。');
  }catch(e){setError((e as Error).message);}
  finally{setBusy('');}
 };
 const chosen=results?.find(item=>item.user_id===selected);
 return <Dialog title="单书阅读授权" className="rr-publication-dialog" onClose={()=>{if(!busy)onClose();}}>
  <p>《{book.title}》</p>
  <p>指定读者可在本书发布后阅读全文。授权持续到手动撤回，只适用于本书。</p>
  <form className="web-settings-form" onSubmit={search}>
   <label>查找读者<input type="search" value={query} minLength={2} maxLength={254} required disabled={!!busy}
    onChange={event=>{setQuery(event.target.value);setResults(undefined);setSelected('');}} placeholder="输入用户名或完整邮箱"/></label>
   <button className="rr-button" disabled={!!busy||query.trim().length<2}>{busy==='search'?'正在查找…':'查找读者'}</button>
  </form>
  {results&&(results.length?<div className="rr-book-grant-results"><label>选择一个读者<select value={selected} disabled={!!busy} onChange={e=>setSelected(e.target.value)}>
   <option value="">请选择</option>{results.map(user=><option key={user.user_id} value={user.user_id}>{user.username} · {user.email}</option>)}</select></label>
   <button type="button" className="rr-button rr-primary" disabled={!!busy||!chosen} onClick={()=>{if(chosen)void change(chosen,true);}}>授权阅读全文</button></div>:<p>未找到可授权的读者。已授权的读者会显示在下方。</p>)}
  <h3>已授权读者</h3>
  {(grants.error||error)&&<p className="error" role="alert">{error||grants.error}</p>}
  {grants.loading&&!grants.data?<Loading/>:grants.data?.length?<ul>{grants.data.map(user=><li key={user.user_id}>
   <span><strong>{user.username}</strong><br/><small>{user.email}{user.status!=='active'?' · 账号不可用':''}</small></span>
   <button type="button" className="rr-button" disabled={!!busy} aria-label={'撤回 '+user.username+' 的授权'} onClick={()=>void change(user,false)}>撤回</button>
  </li>)}</ul>:<p>目前没有单书授权。</p>}
 </Dialog>;
}
