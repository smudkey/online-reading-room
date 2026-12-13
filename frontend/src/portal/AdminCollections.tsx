import {useMemo,useRef,useState,type FormEvent} from 'react';
import {ArrowDown,ArrowLeft,ArrowUp,ExternalLink,Plus} from 'lucide-react';
import {api,askConfirm,notify,type Book} from '../api';
import {Loading} from '../components';
import {collectionHref,type AdminCollection,type AdminCollectionList,type CollectionEntry} from '../readingCollections';
import {useWebResource} from '../useWebResource';
import './collections.css';

const endpoint='/admin/collections';
const bookLimit=40;
const isPublic=(book?:Book)=>!!book?.access?.published&&!book.removed;
const blank:AdminCollection={id:'',title:'',description:'',items:[],revision:0,published:false};

export default function AdminCollections({books,revision}:{books:Book[];revision:number}){
 const [selected,setSelected]=useState<string|null>(null);
 return <section className="rr-admin-collections">
  {selected===null?<Inventory revision={revision} onSelect={setSelected}/>:
   <EditRoute key={selected} id={selected} books={books} onBack={()=>setSelected(null)}/>}
 </section>;
}

function Inventory({revision,onSelect}:{revision:number;onSelect:(id:string)=>void}){
 const {data,error,loading,refresh}=useWebResource<AdminCollectionList>(endpoint,revision);
 return <>
  <header className="rr-admin-list-heading">
   <div><h2>精选书单</h2><p>把馆藏图书编成有顺序的导读，发布后访客可以浏览和分享。</p></div>
   <div className="rr-list-actions"><a className="rr-button" href={collectionHref()}>查看公开书单 <ExternalLink size={16} aria-hidden="true"/></a><button type="button" className="rr-button rr-primary" onClick={()=>onSelect('')}><Plus size={18} aria-hidden="true"/>新建书单</button></div>
  </header>
  {error?<div role="alert"><p className="error">{error.message}</p><button className="rr-button" type="button" onClick={()=>void refresh()}>重试</button></div>:
   loading&&!data?<Loading/>:data?.items.length?<ul className="rr-admin-list-inventory" aria-label="已有书单">{data.items.map(list=><li key={list.id}>
    <div><h3>{list.title}</h3><span>{list.published?'已发布':'草稿'} · {list.book_count} 本图书</span></div>
    <button className="rr-button" type="button" aria-label={'编辑书单：'+list.title} onClick={()=>onSelect(list.id)}>编辑</button>
   </li>)}</ul>:<div className="rr-empty"><h3>还没有书单</h3><p>可以从一个阅读主题、一个作者或一组入门书开始。</p></div>}
 </>;
}

function EditRoute({id,books,onBack}:{id:string;books:Book[];onBack:()=>void}){
 return id?<LoadEditor id={id} books={books} onBack={onBack}/>:<Editor initial={blank} books={books} onBack={onBack}/>;
}

function LoadEditor({id,books,onBack}:{id:string;books:Book[];onBack:()=>void}){
 const {data,error,refresh}=useWebResource<AdminCollection>(endpoint+'/'+encodeURIComponent(id));
 if(data)return <Editor initial={data} books={books} onBack={onBack}/>;
 return error?<div role="alert"><p className="error">{error.message}</p><div className="rr-list-actions"><button className="rr-button" type="button" onClick={onBack}>返回后台书单</button><button className="rr-button" type="button" onClick={()=>void refresh()}>重试</button></div></div>:<Loading/>;
}

function Editor({initial,books,onBack}:{initial:AdminCollection;books:Book[];onBack:()=>void}){
 const [saved,setSaved]=useState(initial),[title,setTitle]=useState(initial.title),[description,setDescription]=useState(initial.description),[items,setItems]=useState(initial.items),[query,setQuery]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const catalog=useMemo(()=>new Map(books.map(book=>[book.id,book])),[books]);
 const chosen=useMemo(()=>new Set(items.map(item=>item.book_id)),[items]);
 const normalizedQuery=query.trim().toLocaleLowerCase();
 const results=useMemo(()=>normalizedQuery?books.filter(book=>!chosen.has(book.id)&&[book.title,book.author,book.isbn].some(value=>value?.toLocaleLowerCase().includes(normalizedQuery))).slice(0,12):[],[books,chosen,normalizedQuery]);
 const ready=items.length>0&&items.every(item=>isPublic(catalog.get(item.book_id)));
 const dirty=title!==saved.title||description!==saved.description||JSON.stringify(items)!==JSON.stringify(saved.items);
 const lock=useRef(false);
 const back=async()=>{if(!lock.current&&(!dirty||await askConfirm('返回后，本次未保存的编辑会丢失。确定返回吗？')))onBack();};
 const save=async(published:boolean,event?:FormEvent<HTMLFormElement>)=>{
  event?.preventDefault();
  if(lock.current)return;
  if(!title.trim()){setError('请填写书单名称。');return;}
  if(published&&!ready){setError('发布前，请加入至少一本已发布的图书，并移除不可公开的图书。');return;}
  lock.current=true;
  try{
   if(saved.published&&!published&&!await askConfirm('撤回后，读者将无法打开公开书单链接。已复制的私人书单仍可使用。确定撤回吗？'))return;
   setBusy(true);setError('');
   const body={title,description,items,published};
   const value=await (saved.id?api<AdminCollection>(endpoint+'/'+saved.id,'PUT',{...body,revision:saved.revision}):api<AdminCollection>(endpoint,'POST',body));
   setSaved(value);setTitle(value.title);setDescription(value.description);setItems(value.items);
   notify(value.published?'书单已发布。':saved.published?'已撤回，现已保存为草稿。':'草稿已保存。');
  }catch(error){setError((error as Error).message);}
  finally{lock.current=false;setBusy(false);}
 };
 const removeDraft=async()=>{
  if(lock.current)return;
  lock.current=true;
  try{
   if(!await askConfirm('确定永久删除这份草稿吗？书库中的图书会保留。'))return;
   setBusy(true);setError('');
   await api(endpoint+'/'+saved.id+'?revision='+saved.revision,'DELETE');
   notify('草稿已删除。');onBack();
  }catch(error){setError((error as Error).message);}
  finally{lock.current=false;setBusy(false);}
 };
 const move=(index:number,target:number)=>setItems(current=>{
  if(target<0||target>=current.length)return current;
  const next=[...current];[next[index],next[target]]=[next[target],next[index]];return next;
 });
 const add=(id:string)=>setItems(current=>current.length>=bookLimit||current.some(item=>item.book_id===id)?current:[...current,{book_id:id,note:''} satisfies CollectionEntry]);
 return <>
  <button className="rr-button rr-admin-list-back" type="button" disabled={busy} onClick={()=>void back()}><ArrowLeft size={17} aria-hidden="true"/>返回后台书单</button>
  <header className="rr-admin-list-heading"><div><h2>{saved.id?'编辑书单':'新建书单'}</h2><p>{saved.published?'已发布':saved.id?'草稿':'未保存'}{dirty?' · 有未保存的修改':''}</p></div>
   {saved.published&&<a className="rr-button" href={collectionHref(saved.id)}>查看公开页面 <ExternalLink size={16} aria-hidden="true"/></a>}
  </header>
  <form className="rr-collection-editor" onSubmit={event=>void save(saved.published,event)}>
   <fieldset disabled={busy} className="rr-collection-fields">
    <label>书单名称<input value={title} onChange={event=>setTitle(event.target.value)} required maxLength={80}/></label>
    <label>书单导读<textarea value={description} onChange={event=>setDescription(event.target.value)} rows={4} maxLength={1000} placeholder="介绍适合哪些读者、为什么推荐这个顺序。"/></label>
    <div className="rr-collection-field-heading"><h3>书单图书</h3><span aria-live="polite">{items.length} / {bookLimit} 本</span></div>
    <label>按书名、作者或 ISBN 搜索馆藏<input type="search" value={query} onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{if(event.key==='Enter')event.preventDefault();}} maxLength={200} disabled={items.length>=bookLimit}/></label>
    {normalizedQuery&&items.length<bookLimit&&(results.length?<ul className="rr-collection-picker" aria-label="馆藏搜索结果">{results.map(book=><li key={book.id}><div><strong>{book.title}</strong><span>{[book.author,!isPublic(book)?'不可公开':''].filter(Boolean).join(' · ')}</span></div><button className="rr-button" type="button" aria-label={'加入书单：'+book.title} onClick={()=>add(book.id)}>加入</button></li>)}</ul>:<p className="muted" role="status">找不到尚未加入的匹配图书。</p>)}
    {items.length>0&&<ol className="rr-collection-chosen" aria-label="书单中的阅读顺序">{items.map((item,index)=>{
     const book=catalog.get(item.book_id),name=book?.title||'图书不可用';
     return <li key={item.book_id}>
      <div className="rr-collection-chosen-head"><h4>{index+1}. {name}{!isPublic(book)&&<small>不可公开</small>}</h4>
       <div role="group" aria-label={name+'的顺序操作'}>
        <button className="rr-button" type="button" disabled={!index} aria-label={'上移：'+name} onClick={()=>move(index,index-1)}><ArrowUp size={17} aria-hidden="true"/></button>
        <button className="rr-button" type="button" disabled={index===items.length-1} aria-label={'下移：'+name} onClick={()=>move(index,index+1)}><ArrowDown size={17} aria-hidden="true"/></button>
        <button className="rr-button" type="button" aria-label={'移除：'+name} onClick={()=>setItems(current=>current.filter(value=>value.book_id!==item.book_id))}>移除</button>
       </div>
      </div>
      <label>阅读提示<textarea aria-label={name+'的阅读提示'} value={item.note} placeholder="选填：可以从哪一章开始，或带着什么问题读。" rows={2} maxLength={320} onChange={event=>{const note=event.target.value;setItems(current=>current.map(value=>value.book_id===item.book_id?{...value,note}:value));}}/></label>
     </li>;
    })}</ol>}
    <p className="muted">发布要求：至少加入一本图书，且书单中的图书均已发布。VIP 图书仍按原有规则试读或阅读。</p>
   </fieldset>
   {error&&<p className="error" role="alert">{error}</p>}
   <div className="rr-list-actions">
    {saved.published?<><button className="rr-button rr-primary" type="submit" disabled={busy||!ready||!dirty}>更新已发布书单</button><button className="rr-button" type="button" disabled={busy} onClick={()=>void save(false)}>保存为草稿并撤回</button></>:
     <><button className="rr-button rr-primary" type="button" disabled={busy||!ready} onClick={()=>void save(true)}>发布书单</button><button className="rr-button" type="submit" disabled={busy||!dirty}>保存草稿</button>{saved.id&&<button className="rr-button" type="button" disabled={busy} onClick={()=>void removeDraft()}>删除草稿</button>}</>}
   </div>
  </form>
 </>;
}
