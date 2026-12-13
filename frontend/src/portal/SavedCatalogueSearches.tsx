import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowRight,Bookmark,BookmarkPlus,Pencil,Trash2} from 'lucide-react';
import {api} from '../api';
import {catalogueHref,formatLabel,type CatalogueFilters} from '../catalogueModel';
import {Dialog} from '../components';
import {RequestError} from '../request';
import {savedSearchEndpoint as endpoint,type SavedSearch as Search,type SavedSearchFilters as Filters,type SavedSearchList as Saved} from '../savedSearchesModel';
import {useSitePreferences} from '../sitePreferences';
import {useWebResource} from '../useWebResource';
import {statusOptions} from './CatalogueControls';
import './savedCatalogueSearches.css';

type Editor={id:string|null;name:string};

export default function SavedCatalogueSearches({filters,active,onApply}:{filters:CatalogueFilters;active:boolean;onApply:(href:string)=>void}){
 const {t}=useSitePreferences();
 const [open,setOpen]=useState<'list'|'save'|null>(null);
 const manage=useRef<HTMLButtonElement>(null),save=useRef<HTMLButtonElement>(null);
 const {page:_,...current}=filters;
 const close=()=>{
  const trigger=open==='save'?save:manage;
  setOpen(null);
  requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}));
 };
 return <>
  <div className="rr-saved-search-tools" role="group" aria-label={t('常用筛选')}>
   <button ref={manage} className="rr-button" type="button" aria-haspopup="dialog" onClick={()=>setOpen('list')}><Bookmark size={16} aria-hidden="true"/>{t('常用筛选')}</button>
   {active&&<button ref={save} className="rr-link" type="button" aria-haspopup="dialog" onClick={()=>setOpen('save')}><BookmarkPlus size={16} aria-hidden="true"/>{t('保存当前筛选')}</button>}
  </div>
  {open&&<SavedSearchDialog current={current} active={active} startSaving={open==='save'} onClose={close} onApply={href=>{setOpen(null);onApply(href);}}/>}
 </>;
}

function SavedSearchDialog({current,active,startSaving,onClose,onApply}:{current:Filters;active:boolean;startSaving:boolean;onClose:()=>void;onApply:(href:string)=>void}){
 const {t}=useSitePreferences();
 const {data,error,loading,refresh}=useWebResource<Saved>(endpoint);
 const description=(f:Partial<Filters>)=>[
  f.q?t('关键词：')+f.q:'',f.category,f.author,f.series,f.format?formatLabel(f.format):'',
  f.access==='free'?t('免费'):f.access==='vip'?'VIP':'',
  f.status?t(statusOptions.find(([value])=>value===f.status)?.[1]??f.status):'',
 ].filter(Boolean).join(' · ');
 const suggested=current.q||current.category||current.author||current.series||(current.format?formatLabel(current.format):'');
 const newEditor=():Editor=>({id:null,name:Array.from(suggested).slice(0,48).join('')});
 const [editor,setEditor]=useState<Editor|null>(()=>startSaving?newEditor():null);
 const [remove,setRemove]=useState<Search|null>(null),[busy,setBusy]=useState(false);
 const [feedback,setFeedback]=useState(''),[failure,setFailure]=useState('');
 const lock=useRef(false),input=useRef<HTMLInputElement>(null),formTitle=useRef<HTMLHeadingElement>(null),add=useRef<HTMLButtonElement>(null),cancelRemove=useRef<HTMLButtonElement>(null);
 const editorKey=editor?editor.id??'new':null;
 useEffect(()=>{if(editorKey)input.current?.focus();},[editorKey]);
 useEffect(()=>{if(remove)cancelRemove.current?.focus();},[remove]);
 const mutate=async(action:()=>Promise<unknown>,message:string)=>{
  if(lock.current)return;
  lock.current=true;setBusy(true);setFailure('');setFeedback('');
  try{
   await action();
   setEditor(null);setRemove(null);setFeedback(message);
   await refresh();
   formTitle.current?.focus({preventScroll:true});
  }catch(err){
   setFailure(err instanceof RequestError&&[409,404,422].includes(err.status??0)?t(err.message):t('操作未完成，请重试。'));
  }finally{lock.current=false;setBusy(false);}
 };
 const submit=(event:FormEvent)=>{
  event.preventDefault();
  if(!editor?.name.trim())return;
  const {id,name}=editor;
  void mutate(()=>id?api(endpoint+'/'+id,'PATCH',{name}):api(endpoint,'POST',{name,filters:current}),t(id?'名称已更新。':'筛选已保存。'));
 };
 return <Dialog className="rr-saved-search-dialog" title={t('常用筛选')} onClose={onClose}>
  <p className="rr-saved-description">{t('保存常用条件，下次打开时按最新馆藏重新找书。')}</p>
  {editor&&<form className="rr-saved-editor" onSubmit={submit}>
   <label>{t('筛选名称')}<input data-dialog-initial-focus ref={input} value={editor.name} maxLength={64} required disabled={busy}
    onChange={event=>setEditor({...editor,name:event.target.value})} placeholder={t('例如：免费的 EPUB 图书')}/></label>
   {!editor.id&&<p>{description(current)}</p>}
   <div className="rr-saved-actions">
    <button className="rr-button" type="button" disabled={busy} onClick={()=>{setEditor(null);setFailure('');requestAnimationFrame(()=>(add.current??formTitle.current)?.focus());}}>{t('取消')}</button>
    <button className="rr-button rr-primary" type="submit" disabled={busy||!editor.name.trim()}>{t(editor.id?'保存名称':'保存筛选')}</button>
   </div>
  </form>}
  {remove&&<div className="rr-saved-editor">
   <p>{t('移除「{name}」这组筛选？',{name:remove.name})}</p>
   <div className="rr-saved-actions">
    <button ref={cancelRemove} className="rr-button" type="button" disabled={busy} onClick={()=>{setRemove(null);setFailure('');formTitle.current?.focus();}}>{t('取消')}</button>
    <button className="rr-button rr-primary" type="button" disabled={busy} onClick={()=>void mutate(()=>api(endpoint+'/'+remove.id,'DELETE'),t('筛选已移除。'))}>{t('确认移除')}</button>
   </div>
  </div>}
  {failure&&<p role="alert" className="rr-saved-message">{failure}</p>}
  <p role="status" className={feedback?'rr-saved-message':'sr-only'}>{feedback}</p>
  <div className="rr-saved-list-heading">
   <h3 ref={formTitle} tabIndex={-1}>{t('我的筛选')}{data&&<small> {data.searches.length}/{data.limit}</small>}</h3>
   {active&&!editor&&!remove&&<button ref={add} className="rr-link" type="button" disabled={busy} onClick={()=>{setEditor(newEditor());setFailure('');setFeedback('');}}><BookmarkPlus size={16} aria-hidden="true"/>{t('保存当前筛选')}</button>}
  </div>
  {loading&&!data&&<p role="status" className="rr-saved-description">{t('正在加载…')}</p>}
  {error&&<div className="rr-saved-list-heading"><p role="alert">{t('暂时无法读取常用筛选。')}</p><button className="rr-button" type="button" disabled={loading} onClick={()=>void refresh()}>{t('重试')}</button></div>}
  {data&&(data.searches.length>0?<ul className="rr-saved-list">
   {data.searches.map(search=><li key={search.id}>
    <button type="button" className="rr-saved-apply" aria-label={t('应用筛选：{name}',{name:search.name})} disabled={busy} onClick={()=>onApply(catalogueHref(search.filters))}>
     <span><strong>{search.name}</strong><small>{description(search.filters)}</small></span><ArrowRight size={17} aria-hidden="true"/>
    </button>
    <button className="rr-icon-button" type="button" title={t('重命名筛选')} aria-label={t('重命名筛选：{name}',{name:search.name})} disabled={busy}
     onClick={()=>{setEditor({id:search.id,name:search.name});setRemove(null);setFailure('');setFeedback('');}}><Pencil size={16} aria-hidden="true"/></button>
    <button className="rr-icon-button" type="button" title={t('移除已保存的筛选')} aria-label={t('移除筛选方案：{name}',{name:search.name})} disabled={busy}
     onClick={()=>{setRemove(search);setEditor(null);setFailure('');setFeedback('');}}><Trash2 size={16} aria-hidden="true"/></button>
   </li>)}
  </ul>:<p className="rr-saved-description">{t('还没有保存的筛选。先输入关键词或选择筛选条件，再保存。')}</p>)}
 </Dialog>;
}
