import {useRef,useState,type FormEvent} from 'react';
import {api,type Book} from './api';
import {Cover,Dialog} from './components';
import {formatLabel} from './catalogueModel';
import FolderLinkImport from './FolderLinkImport';
import LocalBookImport from './LocalBookImport';
import './bookLinkImport.css';

type LinkBook=Book&{duplicate:boolean;format:string};
export default function BookLinkImport({onClose,onReview,onReviewId,onRefresh}:{onClose:()=>void;onReview:(book:Book)=>void;onReviewId:(id:string)=>Promise<void>;onRefresh:()=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[book,setBook]=useState<LinkBook|null>(null);
 const success=useRef<HTMLHeadingElement>(null);
 const [mode,setMode]=useState<'local'|'file'|'folder'>('local');
 const [url,setUrl]=useState('');
 const close=()=>{if(!busy){onRefresh();onClose();}};
 const submit=async(e:FormEvent<HTMLFormElement>)=>{
  e.preventDefault();if(busy)return;
  const url=String(new FormData(e.currentTarget).get('url')||'').trim();
  setBusy(true);setError('');
  try{
   const imported=await api<LinkBook>('/admin/books/import-link','POST',{url},{timeoutMs:120000});
   setBook(imported);
   requestAnimationFrame(()=>success.current?.focus());
  }catch(err){setError((err as Error).message);}
  finally{setBusy(false);}
 };
 return <Dialog title="导入图书" className="web-link-import" onClose={close}>
  <div className="web-import-mode" role="group" aria-label="导入来源">
   {([['local','本地文件'],['file','单本直链'],['folder','文件夹链接']] as const).map(([id,label])=><button type="button" key={id} disabled={busy} aria-pressed={mode===id} onClick={()=>{setMode(id);setError('');}}>{label}</button>)}
  </div>
  <div hidden={mode!=='local'}><LocalBookImport busy={busy} onBusy={setBusy} onReview={onReview} onDone={close}/></div>
  {mode==='folder'?<FolderLinkImport onDone={close} onReview={onReviewId}/>:mode==='file'&&(book?<div className="web-link-result">
   <Cover book={book}/>
   <div><h3 ref={success} tabIndex={-1}>{book.duplicate?'已在书库中':'已创建图书草稿'}</h3>
    <strong>{book.title}</strong>
    <dl><dt>格式</dt><dd>{formatLabel(book.format)}</dd><dt>作者</dt><dd>{book.author||'待补充'}</dd>
     <dt>出版社</dt><dd>{book.publisher||'待补充'}</dd><dt>封面</dt><dd>{book.cover?.state==='ready'?'已提取':'待补充'}</dd><dt>简介</dt><dd>{book.description?.trim()?'已提取':'待补充'}</dd></dl>
   </div>
   <p className="muted">{book.duplicate?'保留了原有书目信息和发布状态。':'核对提取信息、阅读权限和试读范围后即可发布。'}</p>
   <div className="row wrap"><button type="button" className="rr-button" onClick={()=>{setBook(null);setUrl('');}}>继续导入</button><button type="button" className="rr-button rr-primary" onClick={()=>onReview(book)}>核对图书设置</button></div>
  </div>:<form className="web-settings-form" onSubmit={submit} aria-busy={busy}>
   <label>图书下载地址<input type="url" name="url" required maxLength={4096} autoComplete="off" spellCheck={false} readOnly={busy} value={url} onChange={event=>setUrl(event.target.value)} placeholder="https://example.com/book.epub" aria-describedby="web-link-import-hint"/></label>
   <p id="web-link-import-hint" className="muted">粘贴无需登录的图书文件直链。支持 PDF、EPUB、TXT、Markdown，单本不超过 100 MB。</p>
   {error&&<p className="error" role="alert">{error}</p>}
   <div className="row wrap"><button type="button" className="rr-button" onClick={close} disabled={busy}>返回</button><button className="rr-button rr-primary" disabled={busy}>{busy?'正在下载并提取…':'导入为草稿'}</button></div>
   {busy&&<p className="muted" role="status">正在提取书目信息和封面，请稍候。</p>}
  </form>)}
 </Dialog>;
}
