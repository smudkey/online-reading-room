import os,time,subprocess,shutil,threading,json,logging
from pathlib import Path
from .storage import Store,now
from .library import SUPPORTED,import_file,extract,version_file
from .wishlist import reconcile_wishlist

def process_one(store,roots):
    with store.db() as d:
        d.execute('BEGIN IMMEDIATE')
        row=d.execute("SELECT * FROM jobs WHERE status='queued' ORDER BY created LIMIT 1").fetchone()
        if not row:return False
        job=dict(row);d.execute("UPDATE jobs SET status='running',updated=? WHERE id=?",(now(),job['id']))
    jid=job['id']
    def cancelled():return store.one('SELECT cancel FROM jobs WHERE id=?',(jid,))['cancel']
    try:
        if job['type']=='scan':
            paths=[]
            directories=store.rows('SELECT * FROM directories'+(' WHERE id=?' if job['version_id'] else ''),(job['version_id'],) if job['version_id'] else ())
            if not directories:raise ValueError('没有可扫描的文档目录，请在设置中添加')
            for directory in directories:
                root=Path(directory['path']).resolve()
                if not any(root.is_relative_to(r) for r in roots):raise ValueError('扫描目录已不在授权挂载范围内')
                if not root.exists():raise ValueError(f'目录无法访问：{root}')
                for p in (root.rglob('*') if directory['recursive'] else root.glob('*')):
                    if p.is_file() and p.suffix.lower() in SUPPORTED and p.resolve().is_relative_to(root) and not any(part.startswith('.') for part in p.relative_to(root).parts):paths.append(p)
            paths=list(dict.fromkeys(paths))
            store.run('UPDATE jobs SET total=? WHERE id=?',(len(paths),jid))
            try:
                for i,p in enumerate(paths):
                    if cancelled():break
                    import_file(store,p,roots,parent_id=jid);store.run('UPDATE jobs SET progress=?,updated=? WHERE id=?',(i+1,now(),jid))
            finally:
                with store.db() as d:
                    d.execute('BEGIN IMMEDIATE')
                    reconcile_wishlist(d)
        elif job['type']=='layout':
            from .structure import extract_layout, layout_source_key
            version=store.one('SELECT * FROM versions WHERE id=?',(job['version_id'],))
            if not version:raise ValueError('排版提取版本已不存在')
            source=version_file(store,version,roots)
            sections=store.rows('SELECT n,title,text FROM pages WHERE version_id=? ORDER BY n',(version['id'],))
            def progress(count):store.run('UPDATE jobs SET progress=?,updated=? WHERE id=?',(count,now(),jid))
            last_cancel_check=None;cancel_requested=False
            def layout_cancelled():
                # Parser loops check frequently, but opening SQLite for each
                # HTML node/selector would stall low-powered NAS devices.
                nonlocal last_cancel_check,cancel_requested
                tick=time.monotonic()
                if last_cancel_check is None or tick-last_cancel_check>=.1:
                    last_cancel_check=tick;cancel_requested=cancelled()
                return cancel_requested
            layout=extract_layout(source,version['format'],sections,layout_cancelled,progress)
            store.run('''INSERT OR REPLACE INTO layouts(version_id,source_hash,value)
                SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM jobs WHERE id=? AND cancel=0)''',
                      (version['id'],layout_source_key(version),json.dumps(layout,ensure_ascii=False),jid))
        elif job['type']=='ocr':
            from .pdf_text_sync import fill_missing_pages, missing_page_ranges
            version=store.one('SELECT * FROM versions WHERE id=?',(job['version_id'],))
            first=job['start_page'] or 1;last=job['end_page'] or version['pages']
            source=version_file(store,version,roots)
            ranges=missing_page_ranges(store.rows('SELECT n,text FROM pages WHERE version_id=?',(version['id'],)),first,last)
            if not ranges:
                store.run("""UPDATE jobs SET progress=total,status=CASE WHEN cancel=1 THEN 'cancelled' ELSE 'done' END,
                          updated=? WHERE id=?""",(now(),jid))
                return True
            exe=shutil.which('ocrmypdf')
            if not exe:raise RuntimeError('文字识别引擎尚未安装；请启动包含 OCRmyPDF 的 worker 容器')
            target=store.root/'derived'/(version['id']+'-'+jid+'.pdf')
            missing=','.join(str(a) if a==b else f'{a}-{b}' for a,b in ranges)
            command=[exe,'--skip-text','--output-type','pdf','--jobs','1','-l',os.getenv('OCR_LANGUAGES','chi_sim+eng'),'--pages',missing,str(source),str(target)]
            log=store.root/'derived'/(jid+'.log')
            with log.open('w',encoding='utf-8') as f:
                proc=subprocess.Popen(command,stdout=f,stderr=subprocess.STDOUT)
                while proc.poll() is None:
                    if cancelled():proc.terminate();proc.wait(timeout=15);break
                    time.sleep(.5)
            if cancelled():
                target.unlink(missing_ok=True)
            elif proc.returncode!=0:raise RuntimeError(log.read_text(encoding='utf-8',errors='replace')[-1600:])
            else:
                _,sections=extract(target,'pdf')
                with store.db() as d:
                    d.execute('BEGIN IMMEDIATE')
                    discard = d.execute('SELECT cancel FROM jobs WHERE id=?',(jid,)).fetchone()['cancel']
                    if not discard:
                        fill_missing_pages(d,version['id'],((s['n']+1,s['title'],s['text']) for s in sections if first<=s['n']+1<=last))
                        d.execute('UPDATE versions SET derived=?,error=\'\' WHERE id=?',(str(target),version['id']))
                        d.execute('UPDATE jobs SET progress=total WHERE id=?',(jid,))
                if discard:
                    target.unlink(missing_ok=True)
                else:
                    from .structure import queue_layout
                    queue_layout(store,version,refresh=True)
        else:raise ValueError('任务类型无效')
        store.run("UPDATE jobs SET status=CASE WHEN cancel=1 THEN 'cancelled' ELSE 'done' END,updated=? WHERE id=?",(now(),jid))
    except Exception as e:store.run("""UPDATE jobs SET status=CASE WHEN cancel=1 THEN 'cancelled' ELSE 'failed' END,
        detail=CASE WHEN cancel=1 THEN '' ELSE ? END,updated=? WHERE id=?""",(str(e)[:2000],now(),jid))
    return True

def loop(store,roots,stop):
    from .covers import backfill_one
    next_cover=0
    while not stop.is_set():
        if not process_one(store,roots):
            if not stop.is_set() and time.monotonic()>=next_cover:
                try:generated=backfill_one(store,roots)
                except Exception:
                    logging.getLogger(__name__).exception('Cover backfill failed')
                    generated=False
                next_cover=time.monotonic()+(1 if generated else 5)
            stop.wait(1)

if __name__=='__main__':
    store=Store(os.getenv('DATA_DIR','./data'));roots=[Path(p).resolve() for p in os.getenv('LIBRARY_DIRS','/library').split(os.pathsep) if p]
    store.run("""UPDATE jobs SET status=CASE WHEN cancel=1 THEN 'cancelled' ELSE 'failed' END,
              detail=CASE WHEN cancel=1 THEN '' ELSE 'Worker 中断，请重试' END WHERE status='running'""")
    loop(store,roots,threading.Event())
