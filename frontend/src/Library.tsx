import {askConfirm} from './api';
import {lazy,Suspense,useDeferredValue,useEffect,useRef,useState} from 'react';
import {Search,LayoutGrid,List,Heart,Upload,Plus,ArrowLeft,BookOpen,Ellipsis,ListPlus,Pencil,ImagePlus} from 'lucide-react';
import {api,go,readBook,shelfContextQuery,notify,run,duration,wordLabel,type Book,type BookCover,type Shelf,type Stats} from './api';
import {Cover,Dialog,Empty,Loading} from './components';
const Statistics=lazy(()=>import('./Statistics'));
import BookRemovalAction from './BookRemovalAction';
import AddExistingToShelf from './AddExistingToShelf';
import LibraryPager from './LibraryPager';
import {libraryPage} from './libraryPagination';
import {bookOrderRanks} from './shelfReadingOrder';
import './shelfOrder.css';
import './bookDetail.css';
import './libraryCovers.css';
import BookCoverEditor from './BookCoverEditor';
import RecentReading from './RecentReading';
import {readLibraryView} from './libraryView';
import {inProgressReading} from './readingHistory';
import './libraryMobile.css';
import {CatalogFacetControl,FacetLinks} from './CatalogFacetControl';
import {facetFromParams,facetQuery,matchesCatalog,type Facet} from './catalogFacets';
const ShelfOrderEditor=lazy(()=>import('./ShelfOrderEditor'));
export const statusNames:Record<string,string>={to_read:'待读',reading:'在读',finished:'已读'};
export function MetadataEditor({book,onClose,onSaved}:{book:Book;onClose:()=>void;onSaved:()=>void}){
 const [saving,setSaving]=useState(false),[error,setError]=useState('');
 return <Dialog title="编辑图书资料" onClose={()=>{if(!saving)onClose();}}><form onSubmit={async e=>{
  e.preventDefault();if(saving)return;const f=new FormData(e.currentTarget);setError('');setSaving(true);
  try{
   const fields=Object.fromEntries(f);
   await api('/books/'+book.id,'PATCH',{...fields,year:fields.year?+String(fields.year):null,
    print_pages:fields.print_pages?+String(fields.print_pages):null,tags:String(fields.tags).split(/[,，]/).map(s=>s.trim()).filter(Boolean)});
   onSaved();onClose();notify('资料已保存');
  }catch(e){setError((e as Error).message);}finally{setSaving(false);}
 }}>
  <div className="form-grid">
   {([['title','书名',book.title],['author','作者',book.author],['publisher','出版社',book.publisher],['year','出版年份',book.year],
    ['print_pages','纸书页数',book.print_pages],['isbn','ISBN',book.isbn],['series','系列',book.series],
    ['tags','标签（逗号分隔）',book.tags.join('，')]] as const).map(([k,l,v])=>{
    const numeric=k==='year'||k==='print_pages';
    return <label key={k}>{l}<input name={k} defaultValue={v??''} required={k==='title'} type={numeric?'number':'text'}
     disabled={saving} maxLength={k==='isbn'?30:k==='tags'?2000:240} min={numeric?1:undefined}
     max={k==='year'?9999:k==='print_pages'?100000:undefined}/></label>;
   })}
   <label>阅读状态<select name="status" defaultValue={book.status} disabled={saving}>{Object.entries(statusNames).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
  </div>
  <label>简介<textarea name="description" rows={4} maxLength={4000} defaultValue={book.description??''} disabled={saving} className="metadata-textarea"/></label>
  <p className="muted fine">PDF 文件页数由文件解析，纸书页数可单独补充。</p>
  {error&&<p className="error" role="alert">{error}</p>}
  <button className="primary" disabled={saving}>{saving?'保存中…':'保存资料'}</button>
 </form></Dialog>;
}
export function AddToShelf({books,shelves,onSaved,onClose}:{books:Book[];shelves:Shelf[];onSaved:()=>void;onClose:()=>void}){return <Dialog title="加入书单" onClose={onClose}><form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);const id=String(f.get('shelf'));const ids=books.map(b=>b.id);const s=shelves.find(s=>s.id===id);run((s?api('/shelves/'+s.id+'/books','POST',{book_ids:ids}):api('/shelves','POST',{name:f.get('name')||'我的书单',book_ids:ids})).then(()=>{onSaved();onClose();notify('已加入书单');}));}}><label>书单<select name="shelf"><option value="new">新建书单</option>{shelves.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>新书单名称<input name="name" placeholder="例如：理财入门"/></label><p className="muted">选中 {books.length} 本图书，按当前顺序加入。</p><button className="primary">保存到书单</button></form></Dialog>;}
export default function Library({books,counts,shelves,filter,onRefresh,onUpload,onShelfChange}:{books:Book[];counts:{books:number;files:number;archives:number};shelves:Shelf[];filter:string;onRefresh:()=>void;onUpload:()=>void;onShelfChange:(shelf:Shelf)=>void}){const [editingOrder,setEditingOrder]=useState(false);const [choosing,setChoosing]=useState(false);const [search,setSearch]=useState('');const [format,setFormat]=useState('');const [status,setStatus]=useState('');const [view,setView]=useState(()=>readLibraryView('grid'));const [selected,setSelected]=useState<string[]>([]);const [adding,setAdding]=useState(false);const [sort,setSort]=useState('recent');const [page,setPage]=useState(1),[pageSize,setPageSize]=useState(24);const q=useDeferredValue(search.trim());const facet=facetFromParams(new URLSearchParams(location.hash.split('?')[1]));const chooseFacet=(value:Facet|null)=>go('/library'+(filter==='all'?'':'/'+filter)+facetQuery(value));const shelf=shelves.find(s=>s.id===filter);const ranks=shelf?bookOrderRanks(shelf.book_ids,books.map(book=>book.id)):null;const base=filter==='reading'?inProgressReading(books):books.filter(b=>filter==='favorite'?b.favorite:statusNames[filter]?b.status===filter:ranks?ranks.has(b.id):true);const results=base.filter(b=>matchesCatalog(b,q,facet)&&(!format||b.versions.some(v=>v.format===format))&&(!status||b.status===status));if(sort==='title')results.sort((a,b)=>a.title.localeCompare(b.title,'zh'));if(ranks&&sort==='recent')results.sort((a,b)=>ranks.get(a.id)!-ranks.get(b.id)!);
 const title=filter==='removed'?'已移出图书':filter==='favorite'?'收藏图书':statusNames[filter]||shelf?.name||'我的书库';
 const gridHeading=useRef<HTMLDivElement>(null);
 const activeView=filter==='reading'?'list':view;
 const home=filter==='all';
 const changePage=(value:number)=>{setPage(value);requestAnimationFrame(()=>{gridHeading.current?.scrollIntoView({block:'start'});gridHeading.current?.focus({preventScroll:true});});};
 const visible=libraryPage(results,page,pageSize);
 useEffect(()=>{setSelected([]);setEditingOrder(false);setSearch('');setFormat('');setStatus('');if(filter==='reading')window.scrollTo(0,0);},[filter]);
 useEffect(()=>setPage(1),[filter,q,format,status,sort,pageSize,facet?.kind,facet?.value]);
 return <section className="page library">
  <div className={'page-heading'+(home?' library-home-heading':'')}><h1>{title}</h1>
   <div className="shelf-order-heading">
    {!home&&<span className="muted">{base.length} 本图书</span>}
    {shelf&&<button onClick={()=>setChoosing(true)}>从书库添加</button>}
    {shelf&&base.length>1&&<button onClick={()=>setEditingOrder(true)}>编辑阅读顺序</button>}
    {shelf?<button className="primary library-desktop-upload" onClick={onUpload}>上传到此书单</button>:home&&<button className="icon-button library-desktop-upload" aria-label="添加书籍" title="添加书籍" onClick={onUpload}><Plus size={22}/></button>}
   </div>
  </div>
  {home&&!facet&&<RecentReading books={books} statusNames={statusNames}/>}
  <section className="library-collection" aria-labelledby="library-collection-title">
   <div ref={gridHeading} tabIndex={-1} className="section-heading library-results-heading">
    <h2 id="library-collection-title">{q||format||status||facet?`找到 ${results.length} / ${base.length} 本`:filter==='reading'?`全部在读 ${base.length} 本`:`全部图书 ${base.length} 本`}</h2>
    <div className="row">
     <select aria-label="排序方式" value={sort} onChange={e=>setSort(e.target.value)}><option value="recent">{shelf?'书单顺序':filter==='reading'?'最近阅读':'最近添加'}</option><option value="title">书名排序</option></select>
     {filter!=='reading'&&<><button aria-label="网格视图" aria-pressed={activeView==='grid'} className={activeView==='grid'?'selected':''} onClick={()=>setView('grid')}><LayoutGrid size={18}/></button><button aria-label="列表视图" aria-pressed={activeView==='list'} className={activeView==='list'?'selected':''} onClick={()=>setView('list')}><List size={18}/></button></>}
    </div>
   </div>
   <div className="library-filter-bar">
    <div className="search-box library-search-box"><Search size={18} aria-hidden="true"/>
     <input type="search" aria-label="搜索图书" placeholder="搜索书名、作者或 ISBN" value={search} onChange={e=>setSearch(e.target.value)}/>
    </div>
    <div className="library-filter-options" aria-label="书库筛选" role="group">
     <CatalogFacetControl books={base} facet={facet} onPick={chooseFacet}/>
     <select aria-label="文件格式" value={format} onChange={e=>setFormat(e.target.value)}><option value="">全部格式</option>
      {['pdf','epub','txt','md'].map(x=><option key={x} value={x}>{x.toUpperCase()}</option>)}
     </select>
     {!statusNames[filter]&&<select aria-label="阅读状态" value={status} onChange={e=>setStatus(e.target.value)}><option value="">全部状态</option>
      {Object.entries(statusNames).map(([v,l])=><option key={v} value={v}>{l}</option>)}
     </select>}
     {(format||status||search||facet)&&<button className="text-button library-filter-reset" onClick={()=>{setFormat('');setStatus('');setSearch('');if(facet)chooseFacet(null);}}>清除筛选</button>}
    </div>
   </div>
   <div className="library-result-meta">
    <span className="muted fine">全库 {counts.books} 本 · {counts.files} 个文件{counts.archives?` · ${counts.archives} 个归档`:''}</span>
    {selected.length>0&&<div className="library-selection">
     <strong>已选 {selected.length} 本</strong><button onClick={()=>setAdding(true)}>加入书单</button>
     <BookRemovalAction ids={selected} removed={filter==='removed'} onDone={()=>{setSelected([]);onRefresh();}}/>
     <button onClick={()=>setSelected([])}>取消选择</button>
    </div>}
   </div>
   {filter==='removed'&&<p className="muted fine library-removed-hint">原文件、笔记和阅读记录保留。选择图书可恢复到书库。</p>}
   {results.length===0&&shelf&&!q&&!format&&!status&&!facet?<Empty title="书单暂时没有图书"><p>从总书库选择图书，或直接上传到“{shelf.name}”。</p><div className="row wrap"><button onClick={()=>setChoosing(true)}>从书库添加</button><button className="primary library-desktop-upload" onClick={onUpload}>上传到此书单</button></div></Empty>:results.length===0?<Empty title={filter==='removed'?'没有已移出的图书':books.length===0?'书库暂时没有图书':'没有符合条件的图书'}>{books.length===0?<><p>{filter==='removed'?'移出的图书会保留原文件和阅读记录，可从这里恢复。':'上传图书、扫描 NAS 文件夹，或从“已移出”恢复图书。'}</p>{filter==='removed'?<button className="primary" onClick={()=>go('/library')}>返回书库</button>:<button className="primary library-desktop-upload" onClick={onUpload}>添加书籍</button>}</>:<p>调整关键词或筛选条件后重试。</p>}</Empty>:activeView==='grid'?
    <div className="book-grid">
     {visible.items.map(b=><article className="book-card" key={b.id}>
      <a className="library-book-link" href={'#/book/'+b.id+shelfContextQuery(shelf?.id)} aria-label={'查看 '+b.title+' 详情'}>
       <Cover book={b}/><strong className="book-title" title={b.title}>{b.title}</strong>
      </a>
      {ranks&&<div className="shelf-book-meta"><span className="shelf-book-rank" aria-label={`第 ${ranks.get(b.id)} 本`}>{ranks.get(b.id)}</span><span>{statusNames[b.status]||'待读'}</span></div>}
      <p className="muted author" title={b.author}>{b.author||'作者待补充'}</p>
      <div className="book-bottom">
       <span>{[...new Set(b.versions.map(v=>v.format.toUpperCase()))].join(' / ')}</span>
       <label className="book-select" title={'选择 '+b.title}><input aria-label={'选择 '+b.title} type="checkbox" checked={selected.includes(b.id)} onChange={e=>setSelected(s=>e.target.checked?[...s,b.id]:s.filter(x=>x!==b.id))}/></label>
       <button className="text-button" onClick={()=>readBook(b,shelf?.id)}>阅读</button>
       <button className="icon-button" aria-label={b.favorite?'取消收藏':'收藏图书'} onClick={()=>run(api('/books/'+b.id,'PATCH',{favorite:!b.favorite}).then(onRefresh))}><Heart size={16} fill={b.favorite?'currentColor':'none'}/></button>
      </div>
     </article>)}
    </div>:
    <div className="table-wrap library-book-list">
     <table aria-label="图书列表">
      <thead><tr><th>书名</th><th>作者</th><th>出版社</th><th>出版年份</th><th>PDF 文件页数</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>{visible.items.map(b=><tr key={b.id}>
       <td><div className="shelf-table-title">
        {ranks&&<span className="shelf-book-rank" aria-label={`第 ${ranks.get(b.id)} 本`}>{ranks.get(b.id)}</span>}
        <a className="library-list-book" href={'#/book/'+b.id+shelfContextQuery(shelf?.id)}>
         <div className="library-list-cover" aria-hidden="true"><Cover book={b} small/></div><span>{b.title}</span>
        </a>
       </div></td>
       <td>{b.author||'待补充'}</td><td>{b.publisher||'待补充'}</td><td>{b.year||'待补充'}</td><td>{b.versions.find(v=>v.format==='pdf')?.pages||'不适用'}</td><td>{statusNames[b.status]}</td>
       <td><button onClick={()=>readBook(b,shelf?.id)}>阅读</button></td>
      </tr>)}</tbody>
     </table>
    </div>}
   <LibraryPager range={visible} onPage={changePage} onSize={setPageSize}/></section>{editingOrder&&shelf&&<Suspense fallback={<Loading/>}><ShelfOrderEditor key={shelf.id} shelf={shelf} books={books} statusNames={statusNames} onSaved={saved=>{onShelfChange(saved);setSort('recent');setPage(1);setEditingOrder(false);notify('阅读顺序已保存');}} onClose={()=>setEditingOrder(false)}/></Suspense>}{choosing&&shelf&&<AddExistingToShelf books={books} shelf={shelf} onSaved={onRefresh} onClose={()=>setChoosing(false)}/>} {adding&&<AddToShelf books={books.filter(b=>selected.includes(b.id))} shelves={shelves} onSaved={onRefresh} onClose={()=>setAdding(false)}/>}</section>;
}
export function BookDetail({book,shelves,onRefresh,onCoverChange,shelf}:{book:Book;shelves:Shelf[];onRefresh:()=>void;onCoverChange:(id:string,cover:BookCover)=>void;shelf?:Shelf}){
 const [editing,setEditing]=useState(false);
 const [editingCover,setEditingCover]=useState(false);
 const [adding,setAdding]=useState(false);
 const [tab,setTab]=useState('statistics');
 const [total,setTotal]=useState<Stats>();
 const [mergeId,setMergeId]=useState('');
 const browse=(facet:Facet)=>go('/library'+facetQuery(facet));
 const active=book.versions.find(v=>v.available&&v.id===book.progress?.version_id)
  ||book.versions.find(v=>v.available);
 const pdf=book.versions.find(v=>v.id===active?.id&&v.format==='pdf')||book.versions.find(v=>v.format==='pdf');
 const formats=[...new Set(book.versions.map(v=>v.format.toUpperCase()))];
 const hasText=book.versions.some(v=>v.text_pages>0);
 const action=book.status==='finished'?'重新阅读':book.progress?'继续阅读':'开始阅读';
 const metrics=[
  {label:'阅读时长',value:total?duration(total.seconds):'—'},
  {label:'阅读天数',value:total?total.days+' 天':'—'},
  {label:'新增字数估算',value:total?wordLabel(total.words):'—',hint:!hasText?'原文需先识别文字':undefined},
 ];

 useEffect(()=>{
  let live=true;
  setTotal(undefined);
  api<Stats>('/statistics?start=2020-01-01&book_id='+book.id)
   .then(value=>{if(live)setTotal(value);})
   .catch(error=>{if(live)notify(error.message);});
  return()=>{live=false;};
 },[book.id]);

 return <section className="page book-detail" aria-labelledby="book-detail-title">
  <nav className="book-detail-path" aria-label="图书位置">
   <a href={'#/library'+(shelf?'/'+shelf.id:'')}><ArrowLeft size={17} aria-hidden="true"/>{shelf?'返回书单':'返回书库'}</a>
   {shelf&&<span>{shelf.name}</span>}
  </nav>
  <div className="book-detail-summary">
   <div className="book-detail-cover">
    <Cover book={book}/>
    {!book.removed&&<button className="book-detail-edit-cover" onClick={()=>setEditingCover(true)}><ImagePlus size={16} aria-hidden="true"/>编辑封面</button>}
   </div>
   <div className="book-detail-identity">
    <div className="book-detail-labels">
     <span className="book-detail-state" data-status={book.status}>{statusNames[book.status]||'待读'}</span>
     {formats.map(format=><span key={format}>{format}</span>)}
    </div>
    <h1 id="book-detail-title">{book.title}</h1>
    <p><FacetLinks book={book} kind="author" empty="作者待补充" onPick={browse}/></p>
   </div>
   <div className="book-detail-actions" aria-label="图书操作" role="group">
    <button className="primary book-detail-read" disabled={!active} onClick={()=>active&&readBook(book,shelf?.id,active.id,book.status==='finished')}>
     <BookOpen size={19} aria-hidden="true"/>{active?action:'文件暂不可读'}
    </button>
    <button aria-pressed={book.favorite} onClick={()=>run(api('/books/'+book.id,'PATCH',{favorite:!book.favorite}).then(onRefresh))}>
     <Heart size={17} aria-hidden="true" fill={book.favorite?'currentColor':'none'}/>{book.favorite?'已收藏':'收藏图书'}
    </button>
    <button onClick={()=>setAdding(true)}><ListPlus size={18} aria-hidden="true"/>加入书单</button>
   </div>
  </div>

  <section className="book-detail-metadata" aria-labelledby="publication-title">
   <div className="book-detail-section-head">
    <h2 id="publication-title">出版与版本</h2>
    <details className="book-detail-manage">
     <summary><Ellipsis size={18} aria-hidden="true"/>管理图书</summary>
     <div>
      <button onClick={()=>setEditing(true)}><Pencil size={16} aria-hidden="true"/>编辑资料</button>
      <BookRemovalAction ids={[book.id]} removed={!!book.removed} onDone={()=>{onRefresh();go('/library');}}/>
     </div>
    </details>
   </div>
   <dl className="book-detail-facts">
    <div><dt>出版社</dt><dd><FacetLinks book={book} kind="publisher" onPick={browse}/></dd></div>
    <div><dt>出版年份</dt><dd>{book.year||'待补充'}</dd></div>
    <div><dt>PDF 文件页数</dt><dd>{pdf?.pages?pdf.pages+' 页':pdf?'待补充':'不适用'}</dd></div>
    <div><dt>纸书页数</dt><dd>{book.print_pages?book.print_pages+' 页':'待补充'}</dd></div>
    <div><dt>ISBN</dt><dd>{book.isbn||'待补充'}</dd></div>
    <div><dt>系列</dt><dd>{book.series||'未填写'}</dd></div>
   </dl>
   {!!book.tags.length&&<p className="metadata-tags"><FacetLinks book={book} kind="tag" onPick={browse}/></p>}
   {!!book.description&&<div><h3>简介</h3><p className="metadata-description">{book.description}</p></div>}
  </section>

  <section className="book-detail-history" aria-labelledby="book-history-title">
   <div className="book-detail-section-head"><h2 id="book-history-title">阅读记录</h2><span>累计</span></div>
   <dl className="book-detail-metrics">
    {metrics.map(({label,value,hint})=><div key={label}><dt>{label}</dt><dd>{hint?'—':value}</dd>{hint&&<dd className="book-detail-metric-note">{hint}</dd>}</div>)}
   </dl>
  </section>

  <div className="tabs book-detail-tabs" role="group" aria-label="阅读资料">
   {[['statistics','阅读统计'],['notes','笔记'],['versions','文件版本']].map(([id,label])=><button key={id} aria-pressed={tab===id} className={tab===id?'selected':''} onClick={()=>setTab(id)}>{label}</button>)}
  </div>
  {tab==='statistics'&&<Suspense fallback={<Loading/>}><Statistics bookId={book.id}/></Suspense>}
  {tab==='notes'&&<div className="empty"><p>查看本书的高亮、注释和备注。</p><button onClick={()=>go('/notes?book='+book.id)}>查看本书笔记</button></div>}
  {tab==='versions'&&<>
   <h2>文件版本</h2>
   {book.versions.map(v=><div className="version-item" key={v.id}>
    <div><strong>{v.filename}</strong>
     <p className="muted fine">{v.format.toUpperCase()}　{v.pages?v.pages+' 页　':''}可提取文字 {v.text_pages} 页 / 节　{v.available?'可访问':'原文件暂不可访问'}</p>
     <p className="file-path">{v.path}</p>{v.error&&<p className="error">{v.error}</p>}
    </div>
    <button disabled={!v.available} onClick={()=>readBook(book,shelf?.id,v.id)}>阅读此版本</button>
    {v.format==='pdf'&&<button disabled={!v.available} onClick={()=>run(api('/jobs','POST',{type:'ocr',version_id:v.id}).then(()=>notify('整本已加入文字识别任务')))}>识别文字</button>}
   </div>)}
   <details><summary>关联同一本书的另一条记录</summary>
    <p className="muted">从另一条图书详情复制网址末尾的图书 ID。合并会保留文件、笔记和阅读记录。</p>
    <input aria-label="待关联图书ID" value={mergeId} onChange={event=>setMergeId(event.target.value)}/>
    <button disabled={!mergeId.trim()} onClick={async()=>{if(await askConfirm('将另一条图书记录归并到本书？'))run(api('/books/'+book.id+'/merge','POST',{other_id:mergeId.trim()}).then(()=>{onRefresh();notify('已关联文件版本');}));}}>关联版本</button>
   </details>
  </>}
  {editingCover&&<BookCoverEditor book={book} onClose={()=>setEditingCover(false)} onSaved={cover=>{
   onCoverChange(book.id,cover);
   setEditingCover(false);
   notify(cover.state==='pending'?'已恢复自动封面，正在提取':'封面已更新');
  }}/>}
  {editing&&<MetadataEditor book={book} onClose={()=>setEditing(false)} onSaved={onRefresh}/>}
  {adding&&<AddToShelf books={[book]} shelves={shelves} onClose={()=>setAdding(false)} onSaved={onRefresh}/>}
 </section>;
}
