import {useEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {ArrowDown,ArrowUp,GripVertical} from 'lucide-react';
import {api,type Book,type Shelf} from './api';
import {Dialog} from './components';
import {libraryPage} from './libraryPagination';
import {composeBookOrder,moveBookToPosition} from './shelfReadingOrder';
import {RequestError} from './request';

type Props={shelf:Shelf;books:Book[];statusNames:Record<string,string>;onSaved:(shelf:Shelf)=>void;onClose:()=>void};
type Drag={id:string;pointer:number;y:number;x:number;start:number;before:readonly string[];ids:readonly string[]};
const titles=(books:Book[])=>new Map(books.filter(book=>!book.removed).map(book=>[book.id,book]));
const visibleIds=(ids:readonly string[],books:Map<string,Book>)=>[...new Set(ids.filter(id=>books.has(id)))];

export default function ShelfOrderEditor({shelf,books,statusNames,onSaved,onClose}:Props){
 const [byId,setById]=useState(()=>titles(books)),[base,setBase]=useState(shelf.book_ids);
 const [draft,setDraft]=useState<readonly string[]>(()=>visibleIds(shelf.book_ids,byId)),[page,setPage]=useState(1);
 const [target,setTarget]=useState<{id:string;value:string}|null>(null);
 const [pending,setPending]=useState(false),[conflict,setConflict]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [dragging,setDragging]=useState<string|null>(null);
 const list=useRef<HTMLOListElement>(null),scrollbox=useRef<HTMLDivElement>(null),drag=useRef<Drag|null>(null),busy=useRef(false);
 const range=libraryPage(draft,page),before=visibleIds(base,byId);
 const changed=draft.some((id,i)=>id!==before[i]);
 const move=(id:string,position:number)=>{
  if(pending||dragging)return;
  if(!Number.isInteger(position)||position<1||position>draft.length){setError(`请输入 1 至 ${draft.length} 的整数。`);return;}
  const next=moveBookToPosition(draft,id,position);
  setDraft(next);setTarget(null);setPage(Math.ceil(position/range.size));setError('');setNotice(`《${byId.get(id)?.title}》已移到第 ${position} 位。`);
  requestAnimationFrame(()=>[...list.current?.children||[]].find(row=>(row as HTMLElement).dataset.orderBook===id)?.scrollIntoView({block:'nearest'}));
 };
 const save=async()=>{
  if(busy.current||!changed||conflict||drag.current)return;
  busy.current=true;setPending(true);setError('');
  try{const saved=await api<Shelf>(`/shelves/${shelf.id}/books/order`,'PUT',{expected_ids:base,book_ids:composeBookOrder(base,draft)});onSaved(saved);}
  catch(error){setError((error as Error).message);setConflict(error instanceof RequestError&&error.status===409);}
  finally{busy.current=false;setPending(false);}
 };
 const reload=async()=>{
  if(busy.current)return;busy.current=true;setPending(true);
  try{
   const [shelves,library]=await Promise.all([api<Shelf[]>('/shelves'),api<{books:Book[]}>('/books')]);
   const latest=shelves.find(item=>item.id===shelf.id);if(!latest)throw new Error('书单已移除，请关闭编辑器。');
   const lookup=titles(library.books);setById(lookup);setBase(latest.book_ids);setDraft(visibleIds(latest.book_ids,lookup));setPage(1);setTarget(null);setConflict(false);setError('');setNotice('已载入最新顺序。');
  }catch(error){setError((error as Error).message);}
  finally{busy.current=false;setPending(false);}
 };
 useEffect(()=>{
  if(!dragging)return;
  let frame=0;
  const hit=()=>{
   const state=drag.current;if(!state||Math.abs(state.y-state.start)<6&&state.ids===state.before)return;
   const row=document.elementFromPoint(state.x,state.y)?.closest<HTMLElement>('[data-order-book]');
   const id=row?.dataset.orderBook;
   if(!id||id===state.id||!row||!list.current?.contains(row))return;
   const from=state.ids.indexOf(state.id),to=state.ids.indexOf(id),rect=row.getBoundingClientRect();
   if(from<to&&state.y<rect.top+rect.height/2||from>to&&state.y>rect.top+rect.height/2)return;
   state.ids=moveBookToPosition(state.ids,state.id,to+1);setDraft(state.ids);
  };
  const onMove=(event:PointerEvent)=>{const state=drag.current;if(!state||state.pointer!==event.pointerId)return;event.preventDefault();state.x=event.clientX;state.y=event.clientY;hit();};
  const stop=(cancel=false)=>{
   const state=drag.current;if(!state)return;
   drag.current=null;setDragging(null);
   if(cancel){setDraft(state.before);setNotice('已取消拖动。');}
   else if(state.ids!==state.before)setNotice(`已移到第 ${state.ids.indexOf(state.id)+1} 位。`);
  };
  const finish=(event:PointerEvent)=>{if(drag.current?.pointer===event.pointerId)stop(event.type==='pointercancel');};
  const blur=()=>stop(true);
  const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();stop(true);}};
  const scroll=()=>{
   const state=drag.current,area=scrollbox.current;
   if(state&&area&&(state.ids!==state.before||Math.abs(state.y-state.start)>=6)){
    const box=area.getBoundingClientRect();
    const delta=state.y<box.top+34?-Math.min(14,(box.top+34-state.y)/4):state.y>box.bottom-34?Math.min(14,(state.y-box.bottom+34)/4):0;
    if(delta){area.scrollTop+=delta;hit();}
   }
   frame=requestAnimationFrame(scroll);
  };
  window.addEventListener('pointermove',onMove,{passive:false});window.addEventListener('pointerup',finish);window.addEventListener('pointercancel',finish);window.addEventListener('blur',blur);window.addEventListener('keydown',escape,true);
  frame=requestAnimationFrame(scroll);
  return()=>{cancelAnimationFrame(frame);window.removeEventListener('pointermove',onMove);window.removeEventListener('pointerup',finish);window.removeEventListener('pointercancel',finish);window.removeEventListener('blur',blur);window.removeEventListener('keydown',escape,true);};
 },[dragging]);
 const startDrag=(event:ReactPointerEvent<HTMLButtonElement>,id:string)=>{
  if(pending||drag.current||event.button!==0||!event.isPrimary)return;
  event.preventDefault();setTarget(null);setError('');
  drag.current={id,pointer:event.pointerId,x:event.clientX,y:event.clientY,start:event.clientY,before:draft,ids:draft};setDragging(id);
 };
 const turn=(next:number)=>{setPage(next);setTarget(null);if(scrollbox.current)scrollbox.current.scrollTop=0;};
 return <Dialog className="shelf-order-dialog" title="编辑阅读顺序" onClose={()=>{if(!pending&&!drag.current)onClose();}}>
  <p className="shelf-order-help muted">{shelf.name} · {draft.length} 本。拖动手柄调整当前页，或用「移到…」跳到任意位置。点「保存顺序」后生效。</p>
  <div ref={scrollbox} className="shelf-order-scroll"><ol ref={list} start={range.start||1} className="shelf-order-list" aria-label="书单中的图书" aria-busy={pending}>
   {range.items.map((id,i)=>{const book=byId.get(id)!;const rank=range.start+i;return <li key={id} data-order-book={id} className={dragging===id?'is-dragging':''}>
    <button type="button" className="shelf-order-grip icon-button" aria-label={'拖动排序：'+book.title} title="拖动，也可用上下方向键" disabled={pending} onPointerDown={event=>startDrag(event,id)} onKeyDown={event=>{if(event.key==='ArrowUp'||event.key==='ArrowDown'){event.preventDefault();const step=event.key==='ArrowUp'?-1:1;if(rank+step>=1&&rank+step<=draft.length)move(id,rank+step);}}}><GripVertical size={19}/></button>
    <div className="shelf-order-title"><span className="shelf-book-rank">{rank}</span><div><strong>{book.title}</strong><small>{statusNames[book.status]||'待读'}</small></div></div>
    <div className="shelf-order-controls"><button type="button" className="icon-button" aria-label={'上移：'+book.title} disabled={pending||!!dragging||rank===1} onClick={()=>move(id,rank-1)}><ArrowUp size={17}/></button><button type="button" className="icon-button" aria-label={'下移：'+book.title} disabled={pending||!!dragging||rank===draft.length} onClick={()=>move(id,rank+1)}><ArrowDown size={17}/></button><button type="button" aria-label={'指定位置：'+book.title} disabled={pending||!!dragging} onClick={()=>{setTarget(target?.id===id?null:{id,value:String(rank)});setError('');}}>移到…</button></div>
    {target?.id===id&&<form className="shelf-order-position" onSubmit={event=>{event.preventDefault();const value=target.value.trim().normalize('NFKC');move(id,/^\d+$/.test(value)?Number(value):NaN);}}><label>移到第 <input aria-label="目标位置" type="text" inputMode="numeric" enterKeyHint="go" value={target.value} onChange={event=>setTarget({id,value:event.target.value})}/> 位</label><button className="primary" disabled={pending}>应用</button></form>}
   </li>;})}
  </ol></div>
  {range.pages>1&&<nav aria-label="编辑顺序分页" className="shelf-order-pages"><button type="button" disabled={pending||!!dragging||range.page===1} onClick={()=>turn(range.page-1)}>上一页</button><span>第 {range.start}–{range.end} 本 / 共 {range.total} 本</span><button type="button" disabled={pending||!!dragging||range.page===range.pages} onClick={()=>turn(range.page+1)}>下一页</button></nav>}
  {error&&<p role="alert" className="error shelf-order-message">{error}</p>}
  <div className="shelf-order-footer"><span className="muted fine" role="status">{notice}</span><div className="row wrap">{conflict&&<button type="button" disabled={pending} onClick={()=>void reload()}>载入最新顺序</button>}<button type="button" disabled={pending||!!dragging} onClick={onClose}>取消</button><button type="button" className="primary" disabled={!changed||pending||conflict||!!dragging} onClick={()=>void save()}>{pending?'处理中…':'保存顺序'}</button></div></div>
 </Dialog>;
}
