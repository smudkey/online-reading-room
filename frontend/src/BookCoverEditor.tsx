import {useState,type FormEvent} from 'react';
import {api,type Book,type BookCover} from './api';
import {Dialog} from './components';
import {prepareCoverUpload} from './coverUpload';

type CoverAction={action:'upload';image:string}|{action:'page';version:string;page:number}|{action:'reset'};

export default function BookCoverEditor({book,onSaved,onClose}:{book:Book;onSaved:(cover:BookCover)=>void;onClose:()=>void}){
 const pdfs=book.versions.filter(version=>version.format==='pdf'&&version.available&&version.pages>0);
 const [version,setVersion]=useState(pdfs.find(item=>item.id===book.progress?.version_id)?.id||pdfs[0]?.id||'');
 const [page,setPage]=useState(String(book.cover?.source==='page'?book.cover.page||1:1));
 const [file,setFile]=useState<File>();
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const selectedPdf=pdfs.find(item=>item.id===version);
 const custom=book.cover?.source==='page'||book.cover?.source==='upload';
 const title=book.cover?.state==='pending'?'正在提取自动封面。':book.cover?.state!=='ready'?'暂时没有封面。':
  book.cover.source==='page'?`当前封面来自 PDF 第 ${book.cover.page||1} 页。`:
   book.cover.source==='upload'?'正在使用上传的图片。':'正在使用文件的自动封面。';
 const save=async(getAction:()=>CoverAction|Promise<CoverAction>)=>{
  if(busy)return;
  setBusy(true);setError('');
  try{
   const action=await getAction();
   const cover=await api<BookCover>('/books/'+encodeURIComponent(book.id)+'/cover','POST',action);
   onSaved(cover);
  }catch(error){setError(error instanceof Error?error.message:'封面未能保存，请重试。');}
  finally{setBusy(false);}
 };
 const upload=(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  if(file)void save(async()=>({action:'upload',image:await prepareCoverUpload(file)}));
 };
 const savePage=(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  const number=Number(page);
  if(selectedPdf&&Number.isInteger(number)&&number>=1&&number<=selectedPdf.pages)void save(()=>({action:'page',version,page:number}));
 };
 return <Dialog title="编辑封面" className="book-cover-dialog" onClose={()=>{if(!busy)onClose();}}>
  <p className="muted fine">{title}</p>
  {error&&<p className="error" role="alert">{error}</p>}
  <form onSubmit={upload}>
   <fieldset disabled={busy}>
    <legend>上传图片</legend>
    <label>封面图片<input type="file" accept="image/jpeg,image/png,image/webp,.jpeg,.jpg,.png,.webp" onChange={event=>setFile(event.target.files?.[0])}/><small>支持 JPEG、PNG 和 WebP。</small></label>
    <button className="primary" disabled={!file}>使用这张图片</button>
   </fieldset>
  </form>
  {selectedPdf&&<form onSubmit={savePage}>
   <fieldset disabled={busy}>
    <legend>从 PDF 选页</legend>
    {pdfs.length>1&&<label>PDF 版本<select value={version} onChange={event=>{setVersion(event.target.value);setPage('1');}}>{pdfs.map(item=><option key={item.id} value={item.id}>{item.filename}</option>)}</select></label>}
    <label>PDF 页码<input type="number" inputMode="numeric" min={1} max={selectedPdf.pages} required value={page} onChange={event=>setPage(event.target.value)}/><small>请输入文件页码（1 到 {selectedPdf.pages}）。</small></label>
    <button className="primary">使用此页</button>
   </fieldset>
  </form>}
  <div className="book-cover-dialog-footer">
   {busy&&<span className="muted fine" role="status">正在保存封面…</span>}
   {custom&&<button type="button" disabled={busy} onClick={()=>void save(()=>({action:'reset'}))}>恢复自动封面</button>}
  </div>
 </Dialog>;
}
