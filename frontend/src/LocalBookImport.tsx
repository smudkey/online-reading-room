import {useId,useRef,useState} from 'react';
import {Upload,X} from 'lucide-react';
import {api,type Book} from './api';
import {editionIssue,hasReadableVersion} from './adminPublicationModel';

type Status='queued'|'uploading'|'new'|'duplicate'|'recovered'|'archive'|'review'|'failed';
type UploadItem={id:number;file:File;status:Status;message?:string;book?:Book};
type UploadResult=(Book&{import_status:'new'|'duplicate'|'recovered'})|{archive:true};
const labels:Record<Status,string>={queued:'待导入',uploading:'正在导入',new:'已建草稿',duplicate:'重复 · 保留原书目',recovered:'已恢复原版本',archive:'已保存归档',review:'版本需检查',failed:'上传失败'};
const supported=/\.(?:pdf|epub|txt|md|markdown|zip)$/i;
const uploadLimit=300*1024*1024;
const requestFailed=(error:unknown)=>error instanceof Error?error.message:'上传未完成，请重试。';

export default function LocalBookImport({busy,onBusy,onReview,onDone,maxFiles=50}:{busy:boolean;onBusy:(busy:boolean)=>void;onReview:(book:Book)=>void;onDone:()=>void;maxFiles?:number}){
 const [items,setItems]=useState<UploadItem[]>([]),[hint,setHint]=useState(''),[dragging,setDragging]=useState(false);
 const input=useRef<HTMLInputElement>(null),sequence=useRef(0),working=useRef(false);
 const help=useId();
 const append=(files:File[])=>{
  if(working.current)return;
  const known=new Set(items.map(item=>[item.file.name,item.file.size,item.file.lastModified].join('\0')));
  const accepted:UploadItem[]=[];let rejected=0,duplicates=0,extra=0;
  for(const file of files){
   if(!supported.test(file.name)||file.size===0||file.size>uploadLimit){rejected++;continue;}
   const key=[file.name,file.size,file.lastModified].join('\0');
   if(known.has(key)){duplicates++;continue;}
   if(items.length+accepted.length>=maxFiles){extra++;continue;}
   known.add(key);accepted.push({id:++sequence.current,file,status:'queued'});
  }
  setItems(previous=>[...previous,...accepted]);
  setHint([rejected?`${rejected} 个文件为空、超出大小或格式不支持`:'',duplicates?`${duplicates} 个文件已在本批队列中`:'',extra?`本批最多 ${maxFiles} 个文件，另有 ${extra} 个未添加`:''].filter(Boolean).join('；'));
 };
 const update=(id:number,changes:Partial<UploadItem>)=>setItems(previous=>previous.map(item=>item.id===id?{...item,...changes}:item));
 const run=async(batch:UploadItem[])=>{
  if(!batch.length||working.current)return;
  working.current=true;onBusy(true);setHint('');
  try{
   for(const item of batch){
    update(item.id,{status:'uploading',message:undefined});
    const form=new FormData();form.append('file',item.file);form.append('workbench','true');
    try{
     const result=await api<UploadResult>('/upload','POST',form);
     if('archive' in result){update(item.id,{status:'archive',message:'压缩包不作为单本图书发布。'});continue;}
     const readable=hasReadableVersion(result);
     update(item.id,{status:readable?result.import_status:'review',book:result,
      message:readable?undefined:result.versions.map(editionIssue).find(Boolean)||'暂未找到可读的文件版本。'});
    }catch(error){update(item.id,{status:'failed',message:requestFailed(error)});}
   }
  }finally{working.current=false;onBusy(false);}
 };
 const queued=items.filter(item=>item.status==='queued');
 const failed=items.filter(item=>item.status==='failed');
 const reviewed=items.filter(item=>item.status==='review').length;
 const completed=items.length-queued.length-items.filter(item=>item.status==='uploading').length;
 return <section className="rr-local-import" aria-label="本地文件导入" aria-busy={busy}>
  <div className="rr-import-drop" data-active={dragging}
   onDragOver={event=>{event.preventDefault();if(!busy)setDragging(true);}} onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setDragging(false);}}
   onDrop={event=>{event.preventDefault();setDragging(false);append(Array.from(event.dataTransfer.files));}}>
   <Upload size={23} aria-hidden="true"/>
   <div><strong>拖入图书文件，或选择文件</strong><p id={help}>PDF、EPUB、TXT、Markdown、ZIP · 每批最多 {maxFiles} 个 · 单个文件 ≤ 300 MB</p><p>新书以免费阅读草稿导入，发布前可在图书设置中改为 VIP。</p></div>
   <input ref={input} type="file" hidden multiple accept=".pdf,.epub,.txt,.md,.markdown,.zip" aria-label="选择图书文件"
    onChange={event=>{append(Array.from(event.target.files||[]));event.target.value='';}}/>
   <button type="button" className="rr-button" aria-describedby={help} disabled={busy} onClick={()=>input.current?.click()}>选择文件</button>
  </div>
  {hint&&<p role="status" className="rr-workbench-note">{hint}</p>}
  {items.length>0&&<>
   <p role="status" className="rr-import-tally">已处理 {completed} / {items.length} 个{reviewed? ` · ${reviewed} 个版本需检查`:''}{failed.length?` · ${failed.length} 个上传失败`:''}</p>
   {busy&&<progress value={completed} max={items.length} aria-label="本批处理进度"/>}
   <ul className="rr-import-items">{items.map(item=><li key={item.id}>
    <div><strong>{item.book?.title||item.file.name}</strong>{item.book&&item.book.title!==item.file.name&&<small>{item.file.name}</small>}</div>
    <span className="rr-import-status" data-status={item.status}>{labels[item.status]}</span>
    {item.book?<button type="button" className="rr-button" disabled={busy} onClick={()=>onReview(item.book!)}>核对</button>:
     item.status==='queued'?<button type="button" className="rr-button rr-import-remove" disabled={busy} aria-label={`移除 ${item.file.name}`} onClick={()=>setItems(previous=>previous.filter(value=>value.id!==item.id))}><X size={15}/></button>:null}
    {item.message&&<small className="rr-import-item-detail">{item.message}</small>}
   </li>)}</ul>
  </>}
  <div className="row wrap">
   {!!failed.length&&!busy&&<button type="button" className="rr-button" onClick={()=>void run(failed)}>重试失败文件</button>}
   {queued.length>0||busy?<button type="button" className="rr-button rr-primary" disabled={busy} onClick={()=>void run(queued)}>{busy?'正在导入…':`导入 ${queued.length} 个文件`}</button>:
    items.length>0&&<button type="button" className="rr-button rr-primary" onClick={onDone}>返回图书管理</button>}
  </div>
 </section>;
}
