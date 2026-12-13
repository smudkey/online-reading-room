import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ChevronDown,ExternalLink} from 'lucide-react';
import {api,askConfirm,notify,type Book} from './api';
import {editionIssue,hasReadableVersion} from './adminPublicationModel';
import {formatLabel} from './catalogueModel';
import AdminBookGrants from './AdminBookGrants';
import {DEFAULT_FREE_DURATION,presetFreeUntil,shanghaiDeadline,shanghaiInput,type FreeDuration} from './bookPromotion';

type Props={book:Book;review:{id:string}|null;busy:boolean;onCover:()=>void;onUpdated:(book:Book)=>void;onDelete?:()=>void};
type SourceResult={book:Book;filled:('description'|'cover')[]};
const labels={description:'简介',cover:'封面'};

export default function BookPolicy({book,review,busy,onCover,onUpdated,onDelete}:Props){
 const access=book.access,readable=hasReadableVersion(book);
 const row=useRef<HTMLDetailsElement>(null);
 const [operation,setOperation]=useState<'save'|'extract'|null>(null),[error,setError]=useState(''),[feedback,setFeedback]=useState('');
 const [description,setDescription]=useState(book.description||'');
 const [mode,setMode]=useState<'free'|'vip'|'limited'>(access?.free_until?'limited':access?.mode||'vip');
 const [duration,setDuration]=useState<FreeDuration>(access?.free_until?'custom':DEFAULT_FREE_DURATION);
 const [freeUntil,setFreeUntil]=useState(()=>access?.free_until?shanghaiInput(access.free_until):'');
 const [grantsOpen,setGrantsOpen]=useState(false);
 const [isbn,setIsbn]=useState(book.isbn||'');
 const locked=busy||operation!==null;
 const coverReady=book.cover?.state==='ready';
 const canExtract=readable&&!book.removed&&(!coverReady||!book.description?.trim())&&book.versions.some(v=>v.available&&!v.error&&['epub','pdf'].includes(v.format));
 const lookup=isbn.trim()?isbn.trim():[book.title,book.author].filter(Boolean).join(' ');
 useEffect(()=>{
  if(!review||!row.current)return;
  const target=row.current;
  target.open=true;
  const frame=requestAnimationFrame(()=>{
   target.querySelector('summary')?.focus({preventScroll:true});
   target.scrollIntoView({block:'start'});
  });
  return ()=>cancelAnimationFrame(frame);
 },[review]);
 const save=async(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  if(locked)return;
  const form=new FormData(event.currentTarget);
  const action=(event.nativeEvent as SubmitEvent).submitter?.getAttribute('data-publication');
  setOperation('save');setError('');setFeedback('');
  try{
   if(action&&!await askConfirm(action==='publish'?'确认发布这本图书？读者将按当前权限和试读范围访问。':'确认撤回这本图书？已有阅读记录会保留。'))return;
   const deadline=mode==='limited'?(access?.free_until&&freeUntil===shanghaiInput(access.free_until)?access.free_until:shanghaiDeadline(freeUntil)):null;
   if(mode==='limited'&&!deadline){setError('请选择限时免费的截止时间。');return;}
   const policy={access_mode:mode==='free'?'free':'vip',free_until:deadline,...(action?{published:action==='publish'}:{}),
    ...(mode!=='free'?{preview_pages:mode==='limited'?15:Number(form.get('preview_pages')),preview_chars:Number(form.get('preview_chars'))}:{})};
   const metadata={title:form.get('title'),author:form.get('author'),publisher:form.get('publisher'),description,isbn,
    series:form.get('series'),year:form.get('year')?Number(form.get('year')):null,
    tags:String(form.get('tags')||'').split(/[,，;；\n]+/).map(tag=>tag.trim()).filter(Boolean)};
   const updated=await api<Book>('/admin/books/'+encodeURIComponent(book.id)+'/editor','PATCH',{policy,metadata});
   onUpdated(updated);setIsbn(updated.isbn||'');setDescription(updated.description||'');
   const message=action==='publish'?'图书已发布':action==='withdraw'?'图书已撤回':'书目和阅读设置已保存';
   setFeedback(message);notify(message);
  }catch(err){setError((err as Error).message);}
  finally{setOperation(null);}
 };
 const extract=async()=>{
  if(locked||!canExtract)return;
  setOperation('extract');setError('');setFeedback('');
  try{
   const result=await api<SourceResult>('/admin/books/'+encodeURIComponent(book.id)+'/extract-source','POST',undefined,{timeoutMs:90000});
   if(result.filled.includes('description')&&!description.trim())setDescription(result.book.description||'');
   onUpdated(result.book);
   setFeedback(result.filled.length?'已从原书补齐：'+result.filled.map(field=>labels[field]).join('、')+'。'
    :'原文件没有可提取的封面或简介。可以手动补充，或前往公开书目核对。');
  }catch(err){setError((err as Error).message);}
  finally{setOperation(null);}
 };
 return <details ref={row} className="web-admin-row">
  <summary>
   <span className="rr-admin-book-name"><strong>{book.title||'未填写书名'}</strong><small>{[book.author,book.publisher].filter(Boolean).join(' · ')||'作者及出版社待补充'}</small></span>
   <span className="rr-admin-book-actions">
    <span className="web-badge">{book.removed?'已移出':access?.published?'已发布':'草稿'} · {access?.free_until?(access.mode==='free'?'限时免费':'VIP（限时已结束）'):access?.mode==='free'?'免费':'VIP'}</span>
    <span className="rr-editor-label">编辑</span><ChevronDown size={16} aria-hidden="true"/>
   </span>
  </summary>
  <form className="web-settings-form rr-book-editor" onSubmit={save} aria-busy={locked}>
   <div className="rr-editor-grid">
    <div className="rr-editor-main">
     <fieldset disabled={locked}>
      <legend>书目信息</legend>
      <div className="form-grid">
       <label className="rr-editor-span">书名<input name="title" defaultValue={book.title} required/></label>
       <label>作者<input name="author" defaultValue={book.author}/></label>
       <label>出版社<input name="publisher" defaultValue={book.publisher}/></label>
       <label>出版年份<input name="year" type="number" min="1" max="9999" defaultValue={book.year??''}/></label>
       <label>ISBN<input name="isbn" value={isbn} onChange={event=>setIsbn(event.target.value)} maxLength={24}/></label>
       <label>丛书<input name="series" defaultValue={book.series||''} maxLength={240}/></label>
       <label>分类标签<input name="tags" defaultValue={book.tags.join('，')} placeholder="以逗号分隔"/></label>
      </div>
     </fieldset>
     <fieldset disabled={locked}>
      <legend>封面和简介</legend>
      <p className="rr-workbench-note">{coverReady?'已有封面':book.cover?.state==='pending'?'封面正在准备':'缺少封面'} · {book.description?.trim()?'已有简介':'缺少简介'}</p>
      <div className="rr-editor-tools">
       {!book.removed&&<button type="button" className="rr-button" onClick={onCover}>编辑封面</button>}
       {canExtract&&<button type="button" className="rr-button" onClick={()=>void extract()}>{operation==='extract'?'正在提取…':'从原书补齐'}</button>}
       <a href={'https://openlibrary.org/search?q='+encodeURIComponent(lookup)} className="rr-button" target="_blank" rel="noopener noreferrer">查公开书目<ExternalLink size={14} aria-hidden="true"/></a>
      </div>
      <label>图书简介<textarea name="description" rows={4} maxLength={4000} value={description} onChange={event=>setDescription(event.target.value)}/></label>
      <p className="rr-workbench-note">原书提取只填空缺。公开资料请核对 ISBN 和版次后再使用。</p>
     </fieldset>
    </div>
    <div className="rr-editor-aside">
     <fieldset disabled={locked}>
      <legend>阅读与发布</legend>
      <label>阅读权限<select name="mode" value={mode} onChange={event=>{
       const next=event.target.value as typeof mode;setMode(next);
       if(next==='limited'&&!freeUntil)setFreeUntil(presetFreeUntil(DEFAULT_FREE_DURATION));
      }}><option value="free">免费完整阅读</option><option value="limited">限时免费</option><option value="vip">VIP 完整阅读</option></select></label>
      {mode==='limited'&&<>
       <label>免费时长<select value={duration} onChange={event=>{
        const next=event.target.value as FreeDuration;setDuration(next);
        if(next!=='custom')setFreeUntil(presetFreeUntil(next));
       }}><option value={DEFAULT_FREE_DURATION}>15 天（默认）</option><option value="20days">20 天</option><option value="30days">30 天</option><option value="40days">40 天</option><option value="custom">自定义截止时间</option></select></label>
       <label>免费截止时间（北京时间）<input type="datetime-local" value={freeUntil} required onChange={event=>{setFreeUntil(event.target.value);setDuration('custom');}}/></label>
       <p className="rr-workbench-note">时长从设置时计算，发布后可阅读全文。到期恢复 VIP，普通读者仍可试读 PDF 原书前 15 页。</p>
      </>}
      {mode!=='free'&&<div className="form-grid">
       {mode==='limited'?<label>到期后 PDF 试读页数<input name="preview_pages" type="number" value={15} readOnly/></label>:
        <label>PDF 试读页数<input name="preview_pages" type="number" min="1" max="100" required defaultValue={access?.preview_pages??15}/></label>}
       <label>文字试读字符数<input name="preview_chars" type="number" min="1" max="100000" required defaultValue={access?.preview_chars??2000}/></label>
      </div>}
      {!book.removed&&<button type="button" className="rr-button" onClick={()=>setGrantsOpen(true)}>单书授权</button>}
     </fieldset>
     <section aria-label="文件版本" className="rr-editor-editions">
      <h3>文件版本 <span>{book.versions.length}</span></h3>
      {book.versions.length?<ul>{book.versions.map(v=><li key={v.id}>
       <span>{formatLabel(v.format)}{v.pages>0?' · '+v.pages+' 页':''}</span>
       <strong>{v.available&&!v.error?'可读':'需检查'}</strong>
       <small>{editionIssue(v)||(/^[a-f0-9]{32}\./i.test(v.filename)?'原文件已入库':v.filename)}</small>
      </li>)}</ul>:<p className="rr-workbench-note">还没有关联图书文件。</p>}
      {!readable&&<p className="rr-workbench-note">可以先保存书目；原文件可读后才能发布。</p>}
     </section>
    </div>
   </div>
   {error&&<p className="error rr-editor-feedback" role="alert">{error}</p>}
   {feedback&&<p className="rr-workbench-note rr-editor-feedback" role="status">{feedback}</p>}
   <div className="rr-editor-footer">
    {onDelete&&<button type="button" className="rr-button rr-draft-delete" disabled={locked} onClick={onDelete}>删除草稿</button>}
    <button className={access?.published||!readable||book.removed?'rr-button rr-primary':'rr-button'} disabled={locked}>{operation==='save'?'正在保存…':'保存修改'}</button>
    {!book.removed&&(access?.published?<button className="rr-button" data-publication="withdraw" disabled={locked}>保存并撤回</button>:
     <button className="rr-button rr-primary" data-publication="publish" disabled={locked||!readable}>保存并发布</button>)}
   </div>
  </form>
  {grantsOpen&&<AdminBookGrants book={book} onClose={()=>setGrantsOpen(false)}/>}
 </details>;
}
