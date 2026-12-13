import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Archive,BookOpen,Pencil,Plus,Sparkles,Trash2} from 'lucide-react';
import {Dialog} from './components';
import {validateWish,type Wish,type WishInput,type WishAction} from './wishPolicy';
import './wishlist.css';

export type WishlistAccess={load:()=>Promise<Wish[]>;change:(action:WishAction)=>Promise<Wish[]>};
type Props=WishlistAccess & {scope:string;onOpen:(bookId:string)=>void;onCount?:(count:number)=>void;refreshKey?:unknown;poll?:boolean};
const empty:WishInput={title:'',author:'',isbn:'',note:''};
const day=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'short',day:'numeric'});
const date=(value:string)=>{const parsed=Date.parse(value);return Number.isFinite(parsed)?day.format(parsed):'';};
const message=(error:unknown)=>error instanceof Error?error.message:'暂时无法访问心愿单，请重试。';

export default function WishlistPanel(props:Props){
 const {scope,onOpen,refreshKey,poll}=props;
 const handlers=useRef(props);handlers.current=props;
 const [wishes,setWishes]=useState<Wish[]>([]),[loaded,setLoaded]=useState(false),[error,setError]=useState('');
 const [archived,setArchived]=useState(false),[editor,setEditor]=useState<Wish|null|undefined>(undefined),[removing,setRemoving]=useState<Wish|null>(null);
 const [busy,setBusy]=useState(false),[formError,setFormError]=useState('');
 const changing=useRef(false),revision=useRef(0);
 const pending=wishes.filter(row=>!row.fulfilled_at),completed=wishes.filter(row=>row.fulfilled_at)
  .sort((a,b)=>(b.fulfilled_at??'').localeCompare(a.fulfilled_at??''));
 const update=(items:Wish[])=>{setWishes(items);setError('');setLoaded(true);handlers.current.onCount?.(items.filter(row=>!row.fulfilled_at).length);};
 const reload=async()=>{
  if(changing.current)return;
  const order=++revision.current;
  try{const items=await handlers.current.load();if(order===revision.current)update(items);}
  catch(e){if(order===revision.current){setError(message(e));setLoaded(true);}}
 };
 useEffect(()=>{
  const check=()=>{if(!document.hidden)void reload();};
  void reload();if(!poll)return ()=>{revision.current++;};
  window.addEventListener('focus',check);document.addEventListener('visibilitychange',check);
  const timer=setInterval(check,12000);
  return()=>{revision.current++;clearInterval(timer);window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check);};
 },[refreshKey,poll]);
 const mutate=async(action:WishAction)=>{
  if(changing.current)return;
  changing.current=true;revision.current++;setBusy(true);setFormError('');
  try{update(await handlers.current.change(action));setEditor(undefined);setRemoving(null);}
  catch(e){setFormError(message(e));}
  finally{changing.current=false;setBusy(false);}
 };
 const submit=(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  const form=new FormData(event.currentTarget);
  try{
   const data=validateWish({title:String(form.get('title')),author:String(form.get('author')),isbn:String(form.get('isbn')),note:String(form.get('note'))});
   void mutate(editor?{action:'edit',id:editor.id,data}:{action:'add',data});
  }catch(e){setFormError(message(e));}
 };
 const shown=archived?completed:pending;
 return <section className="wishlist-panel" aria-label="图书心愿">
  <div className="wishlist-intro">
   <div><p>{scope}</p><p className="muted">记下还未收录的图书。找到对应图书并入库后，心愿会自动达成并归档。</p></div>
   <button type="button" className="primary" disabled={!loaded||!!error||busy} onClick={()=>{setFormError('');setEditor(null);}}><Plus size={18} aria-hidden="true"/>添加心愿</button>
  </div>
  <div className="wishlist-switch" role="group" aria-label="心愿状态">
   <button type="button" aria-pressed={!archived} onClick={()=>setArchived(false)}><Sparkles size={16} aria-hidden="true"/>待达成 <small>{pending.length}</small></button>
   <button type="button" aria-pressed={archived} onClick={()=>setArchived(true)}><Archive size={16} aria-hidden="true"/>已达成归档 <small>{completed.length}</small></button>
  </div>
  {error&&<div className="wishlist-error" role="alert"><p>{error}</p><button type="button" onClick={()=>void reload()}>重试</button></div>}
  {!loaded?<p role="status" className="wishlist-empty">正在读取心愿单…</p>:
   shown.length===0&&!error?<div className="wishlist-empty"><h2>{archived?'还没有已达成的心愿':'还没有待达成的心愿'}</h2><p>{archived?'入库匹配的图书会出现在这里。':'先记下一本想读的书，日后收录时就能找到它。'}</p></div>:
   <ul className="wishlist-rows" aria-label={archived?'已达成的心愿':'待达成的心愿'}>{shown.map(wish=><li key={wish.id}>
    <div className="wishlist-info"><strong>{wish.title}</strong>
     <p className="wishlist-facts">{[wish.author,wish.isbn?'ISBN '+wish.isbn:null,wish.fulfilled_at?'达成于 '+date(wish.fulfilled_at):'添加于 '+date(wish.created)].filter(Boolean).join(' · ')}</p>
     {wish.note&&<p className="wishlist-note">{wish.note}</p>}
     {archived&&wish.book_title&&wish.book_title!==wish.title&&<p className="wishlist-facts">匹配图书：{wish.book_title}</p>}
    </div>
    <div className="wishlist-actions">
     {archived?(wish.book_visible&&wish.book_id?<button type="button" onClick={()=>onOpen(wish.book_id!)}><BookOpen size={16} aria-hidden="true"/>查看图书</button>:<span className="muted">图书暂不可读</span>):
      <><button type="button" aria-label={'编辑心愿：'+wish.title} title="编辑心愿" disabled={busy} onClick={()=>{setFormError('');setEditor(wish);}}><Pencil size={17} aria-hidden="true"/></button>
      <button type="button" aria-label={'移除心愿：'+wish.title} title="移除心愿" disabled={busy} onClick={()=>{setFormError('');setRemoving(wish);}}><Trash2 size={17} aria-hidden="true"/></button></>}
    </div>
   </li>)}</ul>}
  {editor!==undefined&&<Dialog title={editor?'编辑心愿':'添加心愿'} className="wishlist-dialog" onClose={()=>{if(!busy)setEditor(undefined);}}>
   <form onSubmit={submit}>
    <label>书名<input name="title" defaultValue={(editor??empty).title} required maxLength={240} placeholder="例如：漫步华尔街" disabled={busy}/></label>
    <div className="wishlist-form-pair">
     <label>作者（选填）<input name="author" defaultValue={(editor??empty).author} maxLength={240} disabled={busy}/></label>
     <label>ISBN（选填）<input name="isbn" defaultValue={(editor??empty).isbn} maxLength={40} disabled={busy}/></label>
    </div>
    <p className="muted fine">有 ISBN 时按版次匹配，否则按完整书名和填写的作者匹配。</p>
    <label>备注（选填）<textarea name="note" defaultValue={(editor??empty).note} rows={2} maxLength={1000} disabled={busy}/></label>
    {formError&&<p role="alert" className="error">{formError}</p>}
    <div className="wishlist-dialog-actions"><button type="button" disabled={busy} onClick={()=>setEditor(undefined)}>取消</button>
     <button className="primary" disabled={busy}>{busy?'正在保存…':'保存心愿'}</button></div>
   </form>
  </Dialog>}
  {removing&&<Dialog title="移除心愿" className="wishlist-dialog" onClose={()=>{if(!busy)setRemoving(null);}}>
   <p>从心愿单移除《{removing.title}》？</p>
   {formError&&<p role="alert" className="error">{formError}</p>}
   <div className="wishlist-dialog-actions"><button disabled={busy} onClick={()=>setRemoving(null)}>取消</button>
    <button className="wishlist-remove" disabled={busy} onClick={()=>void mutate({action:'delete',id:removing.id})}>确认移除</button></div>
  </Dialog>}
 </section>;
}
