import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ImagePlus,Plus} from 'lucide-react';
import {api,askConfirm,notify} from '../api';
import {prepareCoverUpload} from '../coverUpload';
import {useWebResource} from '../useWebResource';
import {NoticeCard,type NoticeKind,type PublicNotice} from './SiteNotices';

type Status='draft'|'published'|'paused';
type State='draft'|'scheduled'|'active'|'expired'|'paused';
type NoticeForm=Pick<PublicNotice,'kind'|'title'|'body'|'cta_label'|'cta_url'>&{
 placement:'home'|'catalogue'|'both';audience:'all'|'guest'|'reader';locale:'all'|'zh-CN'|'en';
 priority:number;status:Status;starts_at:string|null;ends_at:string|null;
};
type AdminNotice=NoticeForm&Pick<PublicNotice,'id'|'revision'|'has_image'>&{state:State;updated:string};
const endpoint='/admin/notices';
const stateLabel:Record<State,string>={draft:'草稿',scheduled:'待展示',active:'展示中',expired:'已到期',paused:'已停用'};
const placementLabel:Record<NoticeForm['placement'],string>={home:'仅首页',catalogue:'仅找书页',both:'首页和找书页'};
const audienceLabel:Record<NoticeForm['audience'],string>={all:'所有访问者',guest:'仅未登录访客',reader:'仅已登录读者'};
const languageLabel:Record<NoticeForm['locale'],string>={all:'不限语言','zh-CN':'简体中文',en:'English'};
const noticeName=(kind:NoticeKind)=>kind==='ad'?'广告':'公告';
const pathFor=(id:string)=>endpoint+'/'+encodeURIComponent(id);
function editable({kind,title,body,cta_label,cta_url,placement,audience,locale,priority,status,starts_at,ends_at}:NoticeForm):NoticeForm{
 return {kind,title,body,cta_label,cta_url,placement,audience,locale,priority,status,starts_at,ends_at};
}

export default function AdminSiteNotices({revision}:{revision:number}){
 const result=useWebResource<AdminNotice[]>(endpoint,revision);
 const [filter,setFilter]=useState<'all'|NoticeKind>('all'),[editing,setEditing]=useState<AdminNotice|'new'|null>(null);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const editor=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  if(editing){editor.current?.scrollIntoView({block:'nearest'});editor.current?.querySelector<HTMLInputElement>('input[name=title]')?.focus({preventScroll:true});}
 },[editing]);
 const pause=async(item:AdminNotice)=>{
  if(busy)return;
  setBusy(true);setError('');
  try{
   if(!await askConfirm('停用后，这条内容将停止展示，保留在后台。确认停用？'))return;
   await api(pathFor(item.id),'PUT',{...editable(item),status:'paused',revision:item.revision});
   notify('已停用');await result.refresh();
  }catch(err){setError((err as Error).message);}
  finally{setBusy(false);}
 };
 const items=(result.data||[]).filter(item=>filter==='all'||item.kind===filter);
 return <section className="rr-admin-notices" aria-labelledby="rr-notices-title">
  <header className="rr-admin-notices-head">
   <div><h2 id="rr-notices-title">公告与广告</h2><p>管理首页和找书页的展示内容。同一页面每种类型最多展示一条，优先级高者优先。</p></div>
   <button type="button" className="rr-button rr-primary" disabled={busy||editing!==null} onClick={()=>setEditing('new')}><Plus size={16} aria-hidden="true"/>新建内容</button>
  </header>
  {editing&&<div ref={editor} className="rr-notice-editor-host">
   <NoticeEditor key={editing==='new'?'new':editing.id+':'+editing.revision} item={editing==='new'?null:editing}
    onCancel={()=>setEditing(null)} onSaved={async()=>{setEditing(null);await result.refresh();}}/>
  </div>}
  <div className="rr-notices-filters" role="group" aria-label="筛选内容类型">
   {([['all','全部'],['announcement','公告'],['ad','广告']] as const).map(([id,label])=><button type="button" key={id} className="rr-button" aria-pressed={filter===id} onClick={()=>setFilter(id)}>{label}</button>)}
  </div>
  {error&&<p role="alert" className="error">{error}</p>}
  {result.error&&<p role="alert" className="error">{result.error.message} <button type="button" className="rr-button" onClick={()=>void result.refresh()}>重试</button></p>}
  {result.loading&&!result.data?<p role="status">正在加载公告与广告…</p>:
   items.length?<ul className="rr-admin-notice-list">{items.map(item=><li key={item.id}>
    <div><span className="rr-admin-notice-type">{noticeName(item.kind)}</span><strong>{item.title}</strong>
     <p>{placementLabel[item.placement]} · {audienceLabel[item.audience]} · {languageLabel[item.locale]} · 优先级 {item.priority}</p>
     <p>{item.starts_at?.replace('T',' ')||'发布后立即开始'} 至 {item.ends_at?.replace('T',' ')||'不限结束时间'} <span>（北京时间）</span></p>
    </div>
    <span className="rr-notice-state" data-state={item.state}>{stateLabel[item.state]}</span>
    <div className="rr-admin-notice-actions">
     <button type="button" className="rr-button" disabled={busy||editing!==null} onClick={()=>setEditing(item)}>编辑</button>
     {(item.state==='active'||item.state==='scheduled')&&<button type="button" className="rr-button" disabled={busy||editing!==null} onClick={()=>void pause(item)}>停用</button>}
    </div>
   </li>)}</ul>:result.data&&<p className="rr-admin-notices-empty">{filter==='all'?'还没有公告或广告。新建一条内容即可预览，保存为草稿后也可以稍后发布。':'此类型暂无内容。'}</p>}
 </section>;
}

function NoticeEditor({item,onSaved,onCancel}:{item:AdminNotice|null;onSaved:()=>Promise<void>;onCancel:()=>void}){
 const [kind,setKind]=useState<NoticeKind>(item?.kind||'announcement'),[title,setTitle]=useState(item?.title||''),[body,setBody]=useState(item?.body||'');
 const [label,setLabel]=useState(item?.cta_label||''),[url,setUrl]=useState(item?.cta_url||'');
 const [picture,setPicture]=useState<File|null|undefined>(undefined),[localPreview,setLocalPreview]=useState('');
 const [saving,setSaving]=useState(false),[error,setError]=useState('');
 const lock=useRef(false);
 const imageInput=useRef<HTMLInputElement>(null);
 useEffect(()=>{
  if(!picture){setLocalPreview('');return;}
  const src=URL.createObjectURL(picture);setLocalPreview(src);
  return()=>URL.revokeObjectURL(src);
 },[picture]);
 const oldImage=item?.has_image?'/api'+pathFor(item.id)+'/image?rev='+item.revision:undefined;
 const preview=kind==='ad'?(picture===undefined?oldImage:localPreview||undefined):undefined;
 const save=async(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  if(lock.current)return;
  const data=new FormData(event.currentTarget);
  const submitter=(event.nativeEvent as SubmitEvent).submitter;
  const status:Status=submitter?.getAttribute('data-publish')==='true'?'published':item?.status||'draft';
  lock.current=true;setSaving(true);setError('');
  try{
   if(status==='published'&&!await askConfirm('保存为已发布内容。符合位置、人群、语言和时间条件后，读者即可看到。确定继续？'))return;
   const form:NoticeForm={kind,title,body,cta_label:label,cta_url:url,status,
    placement:String(data.get('placement')) as NoticeForm['placement'],
    audience:String(data.get('audience')) as NoticeForm['audience'],locale:String(data.get('locale')) as NoticeForm['locale'],
    priority:Number(data.get('priority')),starts_at:String(data.get('starts_at')||'')||null,ends_at:String(data.get('ends_at')||'')||null};
   const media=kind!=='ad'||picture===undefined?{}:{image:picture?await prepareCoverUpload(picture):null};
   const saved=await api<AdminNotice>(item?pathFor(item.id):endpoint,item?'PUT':'POST',{...form,...media,...(item?{revision:item.revision}:{})});
   notify(saved.state==='scheduled'?'已排期':saved.state==='active'?'已发布':'已保存');await onSaved();
  }catch(err){setError((err as Error).message);}
  finally{lock.current=false;setSaving(false);}
 };
 return <form className="rr-notice-editor" onSubmit={save} aria-busy={saving}>
  <h3>{item?'编辑'+noticeName(item.kind):'新建公告或广告'}</h3>
  <div className="rr-notice-editor-grid">
   <div className="rr-notice-editor-fields">
    <fieldset disabled={saving}>
     <legend>内容</legend>
     <label>内容类型<select value={kind} onChange={event=>setKind(event.target.value as NoticeKind)}><option value="announcement">公告</option><option value="ad">广告</option></select></label>
     <label>标题<input name="title" value={title} onChange={event=>setTitle(event.target.value)} maxLength={80} required placeholder={kind==='ad'?'例如：周末阅读书单':'例如：图书维护通知'}/></label>
     <label>正文<textarea value={body} onChange={event=>setBody(event.target.value)} rows={3} maxLength={360} required/></label>
     <div className="rr-notice-form-pair">
      <label>按钮文字<input value={label} onChange={event=>setLabel(event.target.value)} maxLength={24} placeholder="例如：查看书单"/></label>
      <label>跳转链接<input value={url} onChange={event=>setUrl(event.target.value)} maxLength={1024} inputMode="url" placeholder="#/collections 或 https://…"/></label>
     </div>
     <p className="rr-notice-help">{kind==='ad'?'发布广告时，按钮文字和链接必填。':'按钮可不填；填写时须提供对应链接。'}</p>
     {kind==='ad'&&<div className="rr-notice-image-upload">
      <label><span><ImagePlus size={16} aria-hidden="true"/>广告图片（可选）</span><input ref={imageInput} type="file" accept="image/jpeg,image/png,image/webp,.jpeg,.jpg,.png,.webp"
       onChange={event=>{const file=event.target.files?.[0];if(file)setPicture(file);}}/></label>
      {(picture||picture===undefined&&oldImage)&&<button type="button" className="rr-button" onClick={()=>{setPicture(null);if(imageInput.current)imageInput.current.value='';}}>移除图片</button>}
      <p className="rr-notice-help">建议使用横图。把关键信息也写进正文。</p>
     </div>}
    </fieldset>
    <fieldset disabled={saving}>
     <legend>展示设置</legend>
     <div className="rr-notice-form-pair">
      <label>展示位置<select name="placement" defaultValue={item?.placement||'home'}>{Object.entries(placementLabel).map(([id,text])=><option key={id} value={id}>{text}</option>)}</select></label>
      <label>受众<select name="audience" defaultValue={item?.audience||'all'}>{Object.entries(audienceLabel).map(([id,text])=><option key={id} value={id}>{text}</option>)}</select></label>
      <label>展示语言<select name="locale" defaultValue={item?.locale||'all'}>{Object.entries(languageLabel).map(([id,text])=><option key={id} value={id}>{text}</option>)}</select></label>
      <label>优先级<input name="priority" type="number" min="0" max="100" step="1" defaultValue={item?.priority??50} required/></label>
      <label>开始时间<input name="starts_at" type="datetime-local" defaultValue={item?.starts_at||''}/></label>
      <label>结束时间<input name="ends_at" type="datetime-local" defaultValue={item?.ends_at||''}/></label>
     </div>
     <p className="rr-notice-help">时间使用北京时间。开始时间留空则发布后立即展示，结束时间留空则一直有效。</p>
    </fieldset>
   </div>
   <section className="rr-notice-preview" aria-label="读者侧预览">
    <h4>读者侧预览</h4>
    <NoticeCard content={{kind,title:title.trim()||'预览标题',body:body.trim()||'在这里预览正文。',cta_url:url,cta_label:label}} preview imageSrc={preview}/>
   </section>
  </div>
  {error&&<p role="alert" className="error">{error}</p>}
  <div className="rr-notice-editor-footer">
   <button type="button" className="rr-button" onClick={onCancel} disabled={saving}>取消</button>
   <button type="submit" className={'rr-button'+(item?.status==='published'?' rr-primary':'')} disabled={saving}>{saving?'正在保存…':item&&item.status!=='draft'?'保存修改':'保存草稿'}</button>
   {item?.status!=='published'&&<button type="submit" data-publish="true" className="rr-button rr-primary" disabled={saving}>保存并发布</button>}
  </div>
 </form>;
}
