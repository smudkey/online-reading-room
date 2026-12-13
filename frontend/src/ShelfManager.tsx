import {useEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {ArrowDown,ArrowUp,GripVertical,MoreHorizontal,Pencil,Trash2} from 'lucide-react';
import {api,askConfirm,go,notify,type Shelf} from './api';
import {Dialog,Empty} from './components';
import {createShelfPress,moveShelf,nextShelfMenu} from './shelfManagement';

type Props={shelves:Shelf[];count:(shelf:Shelf)=>number;onCreate:()=>void;onRefresh:()=>Promise<void>;onChange:(shelves:Shelf[])=>void;embedded?:boolean};
type Drag={id:string;pointerId:number;before:string[];ids:string[];startY:number;x:number;y:number;moved:boolean};

export default function ShelfManager({shelves,count,onCreate,onRefresh,onChange,embedded=false}:Props){
 const [menu,setMenu]=useState<string|null>(null);
 const [renaming,setRenaming]=useState<Shelf|null>(null);
 const [name,setName]=useState('');
 const [pending,setPending]=useState(false);
 const [notice,setNotice]=useState('');
 const [draft,setDraft]=useState<string[]|null>(null);
 const [dragging,setDragging]=useState<string|null>(null);
 const list=useRef<HTMLUListElement>(null);
 const drag=useRef<Drag|null>(null);
 const busy=useRef(false);
 const latest=useRef({shelves,onRefresh,onChange});latest.current={shelves,onRefresh,onChange};
 const closeMenu=(focus=false)=>{if(focus&&menu)list.current?.querySelector<HTMLButtonElement>(`[data-shelf-id="${menu}"] .shelf-more`)?.focus();setMenu(null);};

 const saveOrder=async(ids:string[],before:string[])=>{
  if(busy.current)return;
  if(ids.every((id,i)=>id===before[i])){setDraft(null);return;}
  busy.current=true;setPending(true);setDraft(ids);setMenu(null);
  try{
   const saved=await api<Shelf[]>('/shelves/order','PUT',{ids,expected_ids:before});
   latest.current.onChange(saved);setNotice('书单顺序已保存');
  }catch(error){notify((error as Error).message);setNotice('排序未保存，已重新载入书单');}
  finally{await latest.current.onRefresh();setDraft(null);setPending(false);busy.current=false;}
 };
 const saveOrderRef=useRef(saveOrder);saveOrderRef.current=saveOrder;

 useEffect(()=>{
  if(!menu)return;
  const row=list.current?.querySelector<HTMLElement>(`[data-shelf-id="${menu}"]`);
  row?.querySelector<HTMLButtonElement>('.shelf-actions button')?.focus();
  const outside=(event:PointerEvent)=>{if(!row?.contains(event.target as Node))setMenu(null);};
  document.addEventListener('pointerdown',outside);
  return()=>document.removeEventListener('pointerdown',outside);
 },[menu]);

 useEffect(()=>{
  if(!dragging)return;
  let frame=0;
  const moveAtPoint=()=>{
   const state=drag.current;if(!state||!state.moved)return;
   const target=document.elementFromPoint(state.x,state.y)?.closest<HTMLElement>('[data-shelf-id]');
   const id=target?.dataset.shelfId;if(!id||id===state.id||!target||!list.current?.contains(target))return;
   const rect=target.getBoundingClientRect();const from=state.ids.indexOf(state.id),to=state.ids.indexOf(id);
   if(from<to&&state.y<rect.top+rect.height/2||from>to&&state.y>rect.top+rect.height/2)return;
   state.ids=moveShelf(state.ids,state.id,id);setDraft(state.ids);
  };
  const move=(event:PointerEvent)=>{
   const state=drag.current;if(!state||event.pointerId!==state.pointerId)return;
   event.preventDefault();state.x=event.clientX;state.y=event.clientY;
   if(Math.abs(state.y-state.startY)>6)state.moved=true;
   moveAtPoint();
  };
  const finish=(event:PointerEvent)=>{
   const state=drag.current;if(!state||event.pointerId!==state.pointerId)return;
   drag.current=null;setDragging(null);
   if(event.type==='pointercancel'){setDraft(null);setNotice('已取消排序');return;}
   void saveOrderRef.current(state.ids,state.before);
  };
  const cancel=()=>{drag.current=null;setDragging(null);setDraft(null);};
  const scroll=()=>{
   const state=drag.current;
   if(state?.moved){
    const top=window.innerWidth<=760?104:48,bottom=window.innerHeight-(window.innerWidth<=760?112:48);
    const step=state.y<top?-Math.min(14,(top-state.y)/4):state.y>bottom?Math.min(14,(state.y-bottom)/4):0;
    if(step){window.scrollBy(0,step);moveAtPoint();}
   }
   frame=requestAnimationFrame(scroll);
  };
  window.addEventListener('pointermove',move,{passive:false});window.addEventListener('pointerup',finish);window.addEventListener('pointercancel',finish);window.addEventListener('blur',cancel);
  const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();cancel();setNotice('已取消排序');}};
  window.addEventListener('keydown',escape);frame=requestAnimationFrame(scroll);
  return()=>{cancelAnimationFrame(frame);window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',finish);window.removeEventListener('pointercancel',finish);window.removeEventListener('blur',cancel);window.removeEventListener('keydown',escape);};
 },[dragging]);

 const startDrag=(event:ReactPointerEvent<HTMLButtonElement>,id:string)=>{
  if(busy.current||event.button!==0||!event.isPrimary)return;
  event.preventDefault();setMenu(null);
  const ids=shelves.map(s=>s.id);drag.current={id,pointerId:event.pointerId,before:ids,ids:[...ids],startY:event.clientY,x:event.clientX,y:event.clientY,moved:false};
  setDraft(ids);setDragging(id);setNotice('正在调整顺序，松开保存，按 Esc 取消');
 };
 const rename=async()=>{
  if(!renaming||busy.current)return;
  busy.current=true;setPending(true);
  try{
   const saved=await api<Shelf>('/shelves/'+renaming.id+'/name','PATCH',{name:name.trim()});
   latest.current.onChange(latest.current.shelves.map(s=>s.id===saved.id?saved:s));
   setRenaming(null);setNotice('书单已重命名');await latest.current.onRefresh();
  }catch(error){notify((error as Error).message);}
  finally{setPending(false);busy.current=false;}
 };
 const remove=async(shelf:Shelf)=>{
  setMenu(null);
  if(busy.current||!await askConfirm(`移除“${shelf.name}”？图书与笔记仍会保留。`))return;
  busy.current=true;setPending(true);
  try{await api('/shelves/'+shelf.id,'DELETE');latest.current.onChange(latest.current.shelves.filter(s=>s.id!==shelf.id));setNotice('书单已移除');await latest.current.onRefresh();}
  catch(error){notify((error as Error).message);}
  finally{setPending(false);busy.current=false;}
 };
 const byId=new Map(shelves.map(s=>[s.id,s]));
 const ordered=draft?draft.flatMap(id=>byId.has(id)?[byId.get(id)!]:[]):shelves;
 return <section className={(embedded?'rr-embedded-shelves':'page')+' shelf-manager'} onKeyDown={event=>{if(event.key==='Escape'&&menu){event.stopPropagation();closeMenu(true);}}}>
  <div className="page-heading">{embedded?<h2>我的书单</h2>:<h1>我的书单</h1>}<button className={embedded?'rr-button rr-primary':'primary'} onClick={onCreate} disabled={pending||!!dragging}>新建书单</button></div>
  {shelves.length===0?<Empty title="用书单安排阅读顺序"><p>例如创建“周末阅读”，把想读的书按顺序加入。</p>{embedded&&<a className="rr-button" href="#/catalogue">去找书</a>}</Empty>:<>
   <p className="muted shelf-help" id="shelf-help">拖动左侧手柄排序，松开后自动保存。长按书单或点按更多，可重命名、移动或移除。</p>
   <ul className="shelf-list" ref={list} aria-label="书单排序" aria-describedby="shelf-help" aria-busy={pending}>
    {ordered.map((shelf,index)=><ShelfRow key={shelf.id} shelf={shelf} count={count(shelf)} pending={pending||!!dragging} dragging={dragging===shelf.id} expanded={menu===shelf.id} onActions={action=>setMenu(current=>nextShelfMenu(current,shelf.id,action))} onDrag={event=>startDrag(event,shelf.id)} onKeyboardMove={direction=>{const target=ordered[index+direction];if(target)void saveOrder(moveShelf(shelves.map(s=>s.id),shelf.id,target.id),shelves.map(s=>s.id));}}>
     {menu===shelf.id&&<div className="shelf-actions" role="group" aria-label={shelf.name+'的操作'}>
      <button onClick={()=>{setRenaming(shelf);setName(shelf.name);setMenu(null);}}><Pencil size={16}/>重命名</button>
      <button disabled={pending||index===0} onClick={()=>void saveOrder(moveShelf(shelves.map(s=>s.id),shelf.id,ordered[index-1].id),shelves.map(s=>s.id))}><ArrowUp size={16}/>上移</button>
      <button disabled={pending||index===ordered.length-1} onClick={()=>void saveOrder(moveShelf(shelves.map(s=>s.id),shelf.id,ordered[index+1].id),shelves.map(s=>s.id))}><ArrowDown size={16}/>下移</button>
      <button className="danger" onClick={()=>void remove(shelf)}><Trash2 size={16}/>移除书单</button>
     </div>}
    </ShelfRow>)}
   </ul>
  </>}
  <p className="shelf-status muted" role="status" aria-live="polite">{pending?'正在保存…':notice}</p>
  {renaming&&<Dialog title="重命名书单" onClose={()=>{if(!pending)setRenaming(null);}}><form onSubmit={event=>{event.preventDefault();void rename();}}><label>书单名称<input autoFocus value={name} onChange={event=>setName(event.target.value)} required maxLength={100} disabled={pending}/></label><div className="row"><button type="button" disabled={pending} onClick={()=>setRenaming(null)}>取消</button><button className="primary" disabled={pending||!name.trim()}>{pending?'正在保存…':'保存名称'}</button></div></form></Dialog>}
 </section>;
}

function ShelfRow({shelf,count,pending,dragging,expanded,onActions,onDrag,onKeyboardMove,children}:{shelf:Shelf;count:number;pending:boolean;dragging:boolean;expanded:boolean;onActions:(action:'open'|'toggle')=>void;onDrag:(event:ReactPointerEvent<HTMLButtonElement>)=>void;onKeyboardMove:(direction:number)=>void;children:React.ReactNode}){
 const action=useRef(onActions);action.current=onActions;
 const [press]=useState(()=>createShelfPress(()=>action.current('open')));
 useEffect(()=>()=>press.cancel(),[press]);
 return <li className={'shelf-row managed-shelf'+(dragging?' dragging':'')} data-shelf-id={shelf.id}>
  <div className="shelf-main-row">
   <button className="icon-button shelf-drag-handle" aria-label={'拖动排序：'+shelf.name} aria-describedby="shelf-help" title="拖动排序，也可按上、下方向键移动" disabled={pending&&!dragging} onPointerDown={onDrag} onKeyDown={event=>{if(event.key==='ArrowUp'||event.key==='ArrowDown'){event.preventDefault();if(!pending)onKeyboardMove(event.key==='ArrowUp'?-1:1);}}}><GripVertical size={21}/></button>
   <button className="shelf-open" disabled={pending} onPointerDown={event=>{if(event.isPrimary&&event.button===0)press.start(event.clientX,event.clientY);}} onPointerMove={event=>press.move(event.clientX,event.clientY)} onPointerUp={()=>press.end()} onPointerCancel={()=>press.cancel()} onPointerLeave={()=>press.end()} onContextMenu={event=>{event.preventDefault();press.cancel();onActions('open');}} onClick={()=>{if(!press.consumeClick())go('/library/'+shelf.id);}}><span>{shelf.name}</span><small>{count} 本</small></button>
   <button className="icon-button shelf-more" aria-label={'更多操作：'+shelf.name} aria-expanded={expanded} aria-controls={'shelf-actions-'+shelf.id} disabled={pending} onClick={()=>onActions('toggle')}><MoreHorizontal size={22}/></button>
  </div>
  {expanded&&<div id={'shelf-actions-'+shelf.id}>{children}</div>}
 </li>;
}
