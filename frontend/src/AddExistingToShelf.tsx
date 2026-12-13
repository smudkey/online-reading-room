import {useState} from 'react';
import {Search} from 'lucide-react';
import {api,notify,type Book,type Shelf} from './api';
import {Dialog} from './components';

export default function AddExistingToShelf({books,shelf,onSaved,onClose}:{books:Book[];shelf:Shelf;onSaved:()=>void;onClose:()=>void}){
 const [query,setQuery]=useState('');const [selected,setSelected]=useState<string[]>([]);const [busy,setBusy]=useState(false);
 const q=query.trim().toLowerCase();const found=books.filter(b=>!b.removed&&(!q||[b.title,b.author,...b.tags].join(' ').toLowerCase().includes(q)));
 const save=async()=>{setBusy(true);try{await api('/shelves/'+shelf.id+'/books','POST',{book_ids:selected});onSaved();onClose();notify('已添加到“'+shelf.name+'”');}catch(e){notify((e as Error).message);}finally{setBusy(false);}};
 return <Dialog title="从书库添加" onClose={onClose}><p className="muted">选择图书加入“{shelf.name}”。已有图书保持原有顺序。</p><div className="search-box book-picker-search"><Search size={18}/><input aria-label="搜索要加入书单的图书" placeholder="搜索书名、作者或标签" value={query} onChange={e=>setQuery(e.target.value)}/></div><div className="book-picker-list" role="group" aria-label="选择书库图书">{found.map(b=>{const exists=shelf.book_ids.includes(b.id);return <label key={b.id} className={'book-picker-row '+(exists?'already-added':'')}><input type="checkbox" aria-label={'添加 '+b.title} checked={exists||selected.includes(b.id)} disabled={busy||exists||(selected.length>=500&&!selected.includes(b.id))} onChange={e=>setSelected(ids=>e.target.checked?[...ids,b.id]:ids.filter(id=>id!==b.id))}/><span><strong>{b.title}</strong><small>{b.author||'作者待补充'} · {b.versions.map(v=>v.format.toUpperCase()).join(' / ')}</small></span>{exists&&<small>已在书单</small>}</label>;})}{found.length===0&&<p className="muted book-picker-empty">{books.length?'没有匹配的图书，请调整搜索条件。':'书库暂时没有图书，可关闭窗口后上传到此书单。'}</p>}</div><div className="row wrap"><span className="muted">已选 {selected.length} 本</span><button className="primary" disabled={busy||selected.length===0} onClick={()=>void save()}>{busy?'正在添加…':`添加 ${selected.length} 本到书单`}</button></div></Dialog>;
}
