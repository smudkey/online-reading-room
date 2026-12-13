import {useEffect,useMemo,useState} from 'react';
import {api,askConfirm,notify,run,saveFile,type Book,type Note} from './api';
import {Dialog} from './components';
import NoteLibrary from './NoteLibrary';
import {noteBookHref,type NoteBookRow} from './noteBooks';

const base='#/notes';

export default function Notes({books}:{books:Book[]}){
 const [notes,setNotes]=useState<Note[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const [editing,setEditing]=useState<Note|null>(null),[saving,setSaving]=useState(false);
 const refresh=async()=>{
  try{setError('');setNotes(await api<Note[]>('/notes'));}
  catch(reason){setError((reason as Error).message);}
  finally{setLoading(false);}
 };
 useEffect(()=>{void refresh();},[]);
 const rows=useMemo(()=>{
  const index=new Map(books.map(book=>[book.id,book]));
  return notes.map(note=>{
   const book=index.get(note.book_id);
   const version=note.version_id?book?.versions.find(version=>version.id===note.version_id&&version.available):book?.versions.find(version=>version.available);
   return {note,bookKey:note.book_id,title:book?.title||'图书记录',author:book?.author,
    sourceHref:version&&!book?.removed?`#/read/${note.book_id}/${version.id}?note=${encodeURIComponent(note.id)}`:undefined};
  });
 },[notes,books]);
 const exportMd=(records:readonly NoteBookRow<Note>[])=>saveFile('阅读笔记.md',records.map(({title,note})=>
  `## ${title}\n\n${note.quote?'> '+note.quote.replaceAll('\n','\n> '):''}\n\n${note.note}\n\n来源：原第 ${note.page} 页/节；版本 ${note.version_id??'整书'}；${note.updated}\n`).join('\n---\n\n'),'text/markdown;charset=utf-8');
 return <section className="page notes-page">
  <div className="page-heading"><h1>我的笔记</h1></div>
  <NoteLibrary rows={rows} hash={location.hash} base={base} loading={loading} error={error} onRetry={()=>void refresh()}
   exportActions={records=>records.length>0&&<div className="notebook-exports"><button onClick={()=>exportMd(records)}>导出笔记（{records.length}）</button>
    <button onClick={()=>saveFile('阅读笔记.json',JSON.stringify(records.map(row=>row.note),null,2))}>JSON</button></div>}
   noteActions={({note,bookKey})=><><button onClick={()=>setEditing(note)}>编辑注释</button>
    <button onClick={()=>run(api('/notes/'+note.id,'PATCH',{revision:note.revision,important:!note.important}).then(refresh))}>{note.important?'取消重点':'标为重点'}</button>
    <button onClick={async()=>{if(await askConfirm('删除这条记录？'))void run(api('/notes/'+note.id,'DELETE').then(async()=>{
     await refresh();location.hash=noteBookHref(base,notes.some(item=>item.book_id===bookKey&&item.id!==note.id)?bookKey:undefined);notify('已删除；如需恢复，请从备份合并恢复');
    }));}}>删除</button></>}/>
  {editing&&<Dialog title="编辑注释" onClose={async()=>{if(!saving&&await askConfirm('放弃未保存的修改？'))setEditing(null);}}>
   <form onSubmit={event=>{
    event.preventDefault();if(saving)return;
    const note=String(new FormData(event.currentTarget).get('note')||'');setSaving(true);
    void run(api('/notes/'+editing.id,'PATCH',{revision:editing.revision,note}).then(async()=>{setEditing(null);await refresh();notify('笔记已保存');}).finally(()=>setSaving(false)));
   }}>
    {editing.quote&&<blockquote>{editing.quote}</blockquote>}
    <label>注释<textarea name="note" rows={8} defaultValue={editing.note} autoFocus/></label>
    <button className="primary" disabled={saving}>{saving?'保存中…':'保存注释'}</button>
   </form>
  </Dialog>}
 </section>;
}
