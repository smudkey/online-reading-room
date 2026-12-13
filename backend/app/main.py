import os,json,secrets,hashlib,hmac,time,threading,sqlite3,csv,io,re
from pathlib import Path
from contextlib import asynccontextmanager
from datetime import datetime,timezone,date,timedelta
from urllib.parse import urlparse
from fastapi import FastAPI,Request,HTTPException,UploadFile,File,Form,Query
from fastapi.responses import FileResponse,JSONResponse,Response
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware
from starlette._utils import get_route_path
from .storage import Store,uid,now,unpack
from .library import import_file,SUPPORTED,version_file,check_indexed_source,VersionFileError
from .covers import add_cover_routes,cover_metadata,backup_manual_covers,restore_manual_covers
from .catalog_metadata import BOOK_TEXT_COLUMNS,EDITABLE_BOOK_FIELDS,manual_metadata
from .wishlist import add_wishlist_routes,reconcile_wishlist
from .statistics import summarize,dt
from .worker import loop

class ReaderGZipMiddleware(GZipMiddleware):
    async def __call__(self,scope,receive,send):
        # Source downloads (especially PDF byte ranges) retain their original
        # representation; compress indexed JSON and frontend assets instead.
        path=get_route_path(scope) if scope['type']=='http' else ''
        if scope['type']=='http' and (path.startswith('/api/versions/') and path.endswith('/file')
                                      or path.startswith('/api/books/') and path.endswith('/cover')):
            await self.app(scope,receive,send)
        else:await super().__call__(scope,receive,send)

class ReaderAssets(StaticFiles):
    async def get_response(self,path,scope):
        response=await super().get_response(path,scope)
        if response.status_code in (200,304) and re.fullmatch(r'[\w.-]+-[\w-]{8}\.(?:m?js|css)',path):
            response.headers['Cache-Control']='public, max-age=31536000, immutable'
        return response

def password_hash(password,salt=None):
    salt=salt or secrets.token_hex(16)
    return salt+':'+hashlib.scrypt(password.encode(),salt=salt.encode(),n=16384,r=8,p=1).hex()

def create_app(data_dir=None,library_roots=None,start_worker=True,*,standalone_web=False):
    store=Store(data_dir or os.getenv('DATA_DIR','./data'))
    roots=[] if standalone_web else [Path(p).resolve() for p in (library_roots if library_roots is not None else os.getenv('LIBRARY_DIRS','').split(os.pathsep)) if p]
    aliases={}
    for key,internal in [('LIBRARY_HOST_ROOT_1','/library'),('LIBRARY_HOST_ROOT_2','/library2')]:aliases.setdefault(Path(os.getenv(key,internal)).as_posix(),internal)
    roots=[r for i,r in enumerate(roots) if not any(r.exists() and prev.exists() and r.samefile(prev) for prev in roots[:i])]
    token_file=store.root/'setup-token.txt'
    if not token_file.exists():token_file.write_text(secrets.token_urlsafe(24),encoding='utf-8')
    bootstrap=store.root/'bootstrap-password'
    if bootstrap.is_file():
        value=bootstrap.read_text(encoding='utf-8')
        if not store.one('SELECT id FROM users LIMIT 1'):
            if len(value)<12:raise RuntimeError('安装密码至少需要 12 个字符，请在飞牛应用设置中重新配置')
            store.run('INSERT INTO users VALUES(?,?)',('admin',password_hash(value)))
        bootstrap.unlink()
    stop=threading.Event()
    @asynccontextmanager
    async def lifespan(app):
        thread=None
        if start_worker and os.getenv('RUN_WORKER','1')=='1':
            store.run("UPDATE jobs SET status='failed',detail='应用重启，任务可重试' WHERE status='running'")
            thread=threading.Thread(target=loop,args=(store,roots,stop),daemon=True);thread.start()
        yield
        stop.set()
        if thread:thread.join(2)
    app=FastAPI(title='在线阅览室',lifespan=lifespan,docs_url=None,redoc_url=None,openapi_url=None)
    app.add_middleware(ReaderGZipMiddleware,minimum_size=1000,compresslevel=4)
    app.state.store=store;app.state.roots=roots
    if not standalone_web:
        from .mobile_sync import routes as mobile_routes
        app.include_router(mobile_routes(store, roots))
    add_cover_routes(app,store,roots)
    add_wishlist_routes(app,store)
    def safe_path(path):
        p=Path(path).resolve()
        if not any(p.is_relative_to(r) for r in roots+[store.root/'uploads',store.root/'derived']):raise HTTPException(403,'文件不在已授权目录')
        if not p.is_file():raise HTTPException(404,'图书文件暂不可用，请联系管理员' if standalone_web else '原文件暂不可访问，请检查 NAS 挂载并重新扫描')
        return p
    def directory_path(path):
        raw=str(path)
        for external,internal in sorted(aliases.items(),key=lambda x:-len(x[0])):
            if raw==external or raw.startswith(external+'/'):raw=internal+raw[len(external):];break
        p=Path(raw).resolve()
        if not any(p.is_relative_to(r) for r in roots):raise HTTPException(403,'目录尚未授权或挂载；请在飞牛应用设置中添加文档根目录')
        if not p.is_dir():raise HTTPException(404,'目录不存在或无权访问，请检查飞牛目录授权')
        return p
    def display_path(path):
        raw=str(path)
        for external,internal in aliases.items():
            if raw==internal or raw.startswith(internal+'/'):return external+raw[len(internal):]
        return raw
    def book(bid):
        b=store.one('SELECT * FROM books WHERE id=?',(bid,))
        if not b:raise HTTPException(404,'图书不存在')
        b['removed']=store.one('SELECT book_id FROM removed_books WHERE book_id=?',(bid,)) is not None
        b['versions']=store.rows('SELECT * FROM versions WHERE book_id=? ORDER BY created',(bid,))
        for v in b['versions']:
            v['available']=bool(v['available']) and Path(v['path']).is_file();v['filename']=Path(v['path']).name
        p=store.one('SELECT p.* FROM progress p JOIN versions v ON v.id=p.version_id WHERE v.book_id=? ORDER BY p.updated DESC LIMIT 1',(bid,))
        b['progress']=p
        with store.db() as d:
            d.execute('BEGIN')
            b['cover']=cover_metadata(d,' WHERE books.id=?',(bid,)).get(bid,{'state':'missing'})
        return b
    failures={}
    @app.middleware('http')
    async def security(request:Request,call_next):
        path=get_route_path(request.scope)
        if path.startswith('/api/'):
            if request.method not in ['GET','HEAD','OPTIONS']:
                origin=request.headers.get('origin')
                allowed={request.headers.get('host',''),*(value.strip() for value in os.getenv('ALLOWED_HOSTS','127.0.0.1:5173,localhost:5173,127.0.0.1:5174,localhost:5174').split(',') if value.strip())}
                valid_origin=not origin
                if origin:
                    try:
                        parsed=urlparse(origin)
                        web_origin=parsed.scheme in ['http','https'] and bool(parsed.netloc) and parsed.username is None and parsed.password is None and not (parsed.path or parsed.params or parsed.query or parsed.fragment)
                        # Sec-Fetch-Site is set by the browser and cannot be set by
                        # page JavaScript. It describes the public request before
                        # an NAS gateway rewrites Host; forwarded hosts alone do
                        # not establish a trusted origin.
                        valid_origin=web_origin and (parsed.netloc in allowed or request.headers.get('sec-fetch-site')=='same-origin')
                    except ValueError:valid_origin=False
                if request.headers.get('x-requested-with')!='NASReader' or not valid_origin:return JSONResponse({'detail':'请求来源校验失败，请刷新页面后重试'},403)
            from .webapp import authorize
            denial=authorize(store,request)
            if denial is not None:return denial
        response=await call_next(request)
        response.headers['X-Content-Type-Options']='nosniff'
        response.headers['Referrer-Policy']='same-origin'
        response.headers['Content-Security-Policy']="default-src 'self'; script-src 'self'; style-src 'self' blob: 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; connect-src 'self' blob:; worker-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
        if path.startswith('/api/'):
            if not (path.startswith('/api/books/') and path.endswith('/cover') and response.headers.get('Cache-Control')=='private, no-cache'):
                response.headers['Cache-Control']='no-store'
        elif not path.startswith('/assets/'):response.headers['Cache-Control']='no-cache'
        return response
    def login_response():
        token=secrets.token_urlsafe(32)
        store.run('INSERT INTO sessions VALUES(?,?)',(hashlib.sha256(token.encode()).hexdigest(),time.time()+30*86400))
        r=JSONResponse({'ok':True});r.set_cookie('reader_session',token,max_age=30*86400,httponly=True,samesite='strict',secure=os.getenv('COOKIE_SECURE')=='1');return r
    @app.get('/api/health')
    def health():return {'ok':True}
    @app.get('/api/about')
    def about():
        from .release import information
        return information()
    @app.get('/api/auth/status')
    def status(request:Request):
        token=request.cookies.get('reader_session','')
        return {'needs_setup':not bool(store.one('SELECT id FROM users LIMIT 1')),'authenticated':bool(token and store.one('SELECT token FROM sessions WHERE token=? AND expires>?',(hashlib.sha256(token.encode()).hexdigest(),time.time())))}
    @app.post('/api/auth/setup')
    def setup(body:dict):
        if store.one('SELECT id FROM users LIMIT 1'):raise HTTPException(409,'管理员已创建，请登录')
        if not hmac.compare_digest(str(body.get('token','')).strip(),token_file.read_text().strip()):raise HTTPException(403,'设置码不正确')
        if len(body.get('password',''))<12:raise HTTPException(400,'密码至少 12 个字符')
        try:store.run('INSERT INTO users VALUES(?,?)',('admin',password_hash(body['password'])))
        except sqlite3.IntegrityError:raise HTTPException(409,'管理员已创建')
        return login_response()
    @app.get('/api/auth/local-setup-code')
    def local_setup_code(request:Request):
        peer=request.client.host if request.client else ''
        hostname=urlparse('http://'+request.headers.get('host','')).hostname
        if peer not in ['127.0.0.1','::1'] or hostname not in ['127.0.0.1','localhost','::1'] or any(h in request.headers for h in ['x-forwarded-for','forwarded','x-forwarded-host']):
            raise HTTPException(403,'远程访问请使用 NAS 数据目录中的首次设置码')
        if store.one('SELECT id FROM users LIMIT 1'):raise HTTPException(409,'初始化已完成，请登录')
        return {'token':token_file.read_text().strip()}
    @app.post('/api/auth/login')
    def login(body:dict,request:Request):
        host=request.client.host if request.client else 'local';tries=[t for t in failures.get(host,[]) if time.time()-t<300]
        if len(tries)>=10:raise HTTPException(429,'尝试次数较多，请五分钟后重试')
        user=store.one('SELECT * FROM users LIMIT 1');value=body.get('password','')
        if not user or not hmac.compare_digest(password_hash(value,user['password'].split(':')[0]),user['password']):
            failures[host]=tries+[time.time()];raise HTTPException(401,'密码不正确')
        failures.pop(host,None);return login_response()
    @app.post('/api/auth/logout')
    def logout(request:Request):
        store.run('DELETE FROM sessions WHERE token=?',(hashlib.sha256(request.cookies.get('reader_session','').encode()).hexdigest(),))
        r=JSONResponse({'ok':True});r.delete_cookie('reader_session');return r
    @app.get('/api/books')
    def books(include_removed:bool=False,removed:bool=False):
        active='NOT EXISTS(SELECT 1 FROM removed_books r WHERE r.book_id=books.id)'
        where=' WHERE EXISTS(SELECT 1 FROM removed_books r WHERE r.book_id=books.id)' if removed else '' if include_removed else ' WHERE '+active
        # A single read snapshot avoids four connections per book. Listing uses
        # scan/verification availability: probing every NAS file stalls startup.
        # Detail and file/content endpoints still validate the selected source.
        with store.db() as d:
            d.execute('BEGIN')
            data=[unpack(r) for r in d.execute('SELECT books.*,EXISTS(SELECT 1 FROM removed_books r WHERE r.book_id=books.id) removed FROM books'+where+' ORDER BY books.created DESC')]
            by_id={b['id']:b for b in data}
            for b in data:b['removed']=bool(b['removed']);b['versions']=[];b['progress']=None
            for row in d.execute('SELECT v.* FROM versions v JOIN books ON books.id=v.book_id'+where+' ORDER BY v.created'):
                v=unpack(row);v['filename']=Path(v['path']).name
                by_id[v['book_id']]['versions'].append(v)
            for row in d.execute('SELECT p.*,v.book_id FROM progress p JOIN versions v ON v.id=p.version_id JOIN books ON books.id=v.book_id'+where+' ORDER BY p.updated DESC'):
                p=unpack(row);b=by_id[p.pop('book_id')]
                if b['progress'] is None:b['progress']=p
            covers=cover_metadata(d,where)
            for b in data:b['cover']=covers.get(b['id'],{'state':'missing'})
            counts=dict(d.execute('SELECT (SELECT count(*) FROM books WHERE '+active+') books,(SELECT count(*) FROM versions JOIN books ON books.id=versions.book_id WHERE '+active+") files,(SELECT count(*) FROM versions WHERE format='zip') archives,(SELECT count(*) FROM wishlist WHERE fulfilled_at IS NULL) wish_pending").fetchone())
            wish_pending=counts.pop('wish_pending')
            archives=[dict(r) for r in d.execute("SELECT id,path,format FROM versions WHERE format='zip'")]
        return {'books':data,'counts':counts,'archives':archives,'wish_pending':wish_pending}
    def change_book_membership(body,removed):
        ids=body.get('book_ids')
        if not isinstance(ids,list) or not 1<=len(ids)<=500 or any(not isinstance(i,str) or not i for i in ids):raise HTTPException(400,'请选择1至500本图书')
        ids=list(dict.fromkeys(ids));placeholders=','.join('?' for _ in ids)
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE')
            if d.execute('SELECT count(*) FROM books WHERE id IN ('+placeholders+')',ids).fetchone()[0]!=len(ids):raise HTTPException(400,'部分图书已不存在，请刷新后重试')
            if removed:d.executemany('INSERT OR IGNORE INTO removed_books VALUES(?,?)',[(bid,now()) for bid in ids])
            else:d.execute('DELETE FROM removed_books WHERE book_id IN ('+placeholders+')',ids)
            reconcile_wishlist(d)
        return {'ok':True,'count':len(ids),'removed':removed,'original_files_preserved':True}
    @app.post('/api/books/remove')
    def remove_books(body:dict):return change_book_membership(body,True)
    @app.post('/api/books/restore')
    def restore_books(body:dict):return change_book_membership(body,False)
    @app.get('/api/books/{bid}')
    def detail(bid:str):return book(bid)
    @app.patch('/api/books/{bid}')
    def edit(bid:str,body:dict):
        # Older screens may still try to apply cached candidates. Never turn
        # such a fill-only request into a normal overwrite.
        if body.get('fill_missing') is True:raise HTTPException(400,'在线资料查找已移除，请手工编辑图书资料')
        fields=manual_metadata({k:v for k,v in body.items() if k in EDITABLE_BOOK_FIELDS})
        for k in ('title','author','publisher'):
            if k in fields and (not isinstance(fields[k],str) or (k=='title' and not fields[k].strip())):
                raise HTTPException(400,'书名不能为空或图书资料格式无效')
        if 'status' in fields and fields['status'] not in ['to_read','reading','finished']:raise HTTPException(400,'阅读状态无效')
        for k in ['year','print_pages']:
            if k in fields and fields[k] is not None and (type(fields[k]) is not int or fields[k]<1 or fields[k]>(9999 if k=='year' else 100000)):raise HTTPException(400,'年份或页数无效')
        if 'tags' in fields:
            tags=fields['tags']
            if not isinstance(tags,list) or len(tags)>100 or any(not isinstance(tag,str) or len(tag)>120 for tag in tags):
                raise HTTPException(400,'标签格式无效')
            fields['tags']=json.dumps(list(dict.fromkeys(t.strip() for t in tags if t.strip())),ensure_ascii=False)
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE')
            if not d.execute('SELECT 1 FROM books WHERE id=?',(bid,)).fetchone():raise HTTPException(404,'图书不存在')
            if fields:d.execute('UPDATE books SET '+','.join(k+'=?' for k in fields)+',updated=? WHERE id=?',(*fields.values(),now(),bid))
            if fields.keys() & {'title','author','isbn'}:reconcile_wishlist(d)
        return book(bid)
    @app.post('/api/books/{bid}/merge')
    def merge(bid:str,body:dict):
        book(bid);other=body.get('other_id');book(other)
        if other==bid:raise HTTPException(400,'请选择另一条图书记录')
        with store.db() as d:
            for table in ['versions','notes','intervals','exposures']:d.execute(f'UPDATE {table} SET book_id=? WHERE book_id=?',(bid,other))
            d.execute('UPDATE wishlist SET book_id=? WHERE book_id=?',(bid,other))
            d.execute('UPDATE OR IGNORE manual_covers SET book_id=? WHERE book_id=?',(bid,other))
            for shelf in store.rows('SELECT * FROM shelves'):
                ids=list(dict.fromkeys(bid if x==other else x for x in shelf['book_ids']))
                d.execute('UPDATE shelves SET book_ids=? WHERE id=?',(json.dumps(ids),shelf['id']))
            d.execute('DELETE FROM books WHERE id=?',(other,))
            reconcile_wishlist(d)
        return book(bid)
    def append_shelf_in_db(d,sid,ids,missing_ok=False):
        row=d.execute('SELECT book_ids FROM shelves WHERE id=?',(sid,)).fetchone()
        if not row:
            if missing_ok:return False
            raise HTTPException(404,'书单已不存在，请刷新后重试')
        placeholders=','.join('?' for _ in ids)
        count=d.execute('SELECT count(*) FROM books WHERE id IN ('+placeholders+') AND NOT EXISTS(SELECT 1 FROM removed_books r WHERE r.book_id=books.id)',ids).fetchone()[0]
        if count!=len(ids):raise HTTPException(400,'部分图书已不存在或已移出书库，请刷新后重试')
        current=json.loads(row['book_ids'])
        if not isinstance(current,list) or any(not isinstance(i,str) for i in current):raise HTTPException(409,'书单记录格式异常，请检查备份或重新保存书单')
        merged=list(dict.fromkeys(current+ids))
        d.execute('UPDATE shelves SET book_ids=? WHERE id=?',(json.dumps(merged),sid))
        return True
    @app.post('/api/upload')
    async def upload(request:Request,file:UploadFile=File(...),shelf_id:str|None=Form(None),workbench:bool=Form(False)):
        from .web_accounts import require_admin
        from .web_catalog import present_book

        actor=require_admin(store,request) if workbench else None
        ext=Path(file.filename or '').suffix.lower()
        if ext not in SUPPORTED:raise HTTPException(400,'支持 PDF、EPUB、TXT、Markdown 和 ZIP')
        if shelf_id and not store.one('SELECT id FROM shelves WHERE id=?',(shelf_id,)):raise HTTPException(404,'当前书单已不存在，请刷新后重试')
        if shelf_id and ext=='.zip':raise HTTPException(400,'ZIP 是归档文件，请在总书库上传；书单支持 PDF、EPUB、TXT 和 Markdown 图书')
        target=store.root/'uploads'/(uid()+ext);size=0
        try:
            with target.open('wb') as out:
                while chunk:=await file.read(1024*1024):
                    size+=len(chunk)
                    if size>300*1024*1024:raise HTTPException(413,'单个文件上限为 300MB')
                    out.write(chunk)
            report={} if workbench else None
            bid=await __import__('starlette.concurrency',fromlist=['run_in_threadpool']).run_in_threadpool(
                import_file,store,target,roots,original_name=file.filename,report=report,
                draft_access_mode='free' if workbench else None)
            if bid and actor and report is not None:
                # A duplicate in the workbench keeps its publication and removal state.
                result=present_book(store,actor,bid)
                if all(Path(version['path'])!=target for version in result['versions']):
                    target.unlink(missing_ok=True)
                return {**result,**report}
            if bid:
                # Import/re-import requires a fresh publishing decision in the
                # public edition, including a previously removed duplicate.
                store.run('UPDATE web_book_policies SET published=0 WHERE book_id=?',(bid,))
                warning=''
                with store.db() as d:
                    d.execute('BEGIN IMMEDIATE')
                    # Explicit upload is an intentional re-add; automatic scans
                    # continue to preserve removed state.
                    if d.execute('DELETE FROM removed_books WHERE book_id=?',(bid,)).rowcount:reconcile_wishlist(d)
                    if shelf_id and not append_shelf_in_db(d,shelf_id,[bid],missing_ok=True):warning='上传期间书单已被移除，图书已保存在总书库中'
                result=book(bid)
                result['shelf_id']=shelf_id if shelf_id and not warning else None
                if warning:result['warning']=warning
                return result
            return {'archive':True}
        except:
            if not store.one('SELECT id FROM versions WHERE path=?',(str(target),)):target.unlink(missing_ok=True)
            raise
    @app.get('/api/versions/{vid}/file')
    def file(vid:str,original:bool=False):
        v=store.one('SELECT * FROM versions WHERE id=?',(vid,))
        if not v:raise HTTPException(404,'版本不存在')
        try:path=version_file(store,v,roots,prefer_derived=not original)
        except VersionFileError as e:raise HTTPException(e.status,e.detail)
        return FileResponse(path,media_type='application/pdf' if v['format']=='pdf' else 'application/octet-stream')
    @app.get('/api/versions/{vid}/content')
    def content(vid:str,structure:bool=False):
        v=store.one('SELECT * FROM versions WHERE id=?',(vid,))
        if not v:raise HTTPException(404,'版本不存在')
        try:check_indexed_source(store,v,roots)
        except VersionFileError as e:v['available']=False;v['error']=e.detail
        result={'version':v,'sections':store.rows('SELECT n,title,text FROM pages WHERE version_id=? ORDER BY n',(vid,))}
        if structure:
            from .structure import layout_source_key, queue_layout
            result['layout_pending']=queue_layout(store,v)
            cached=store.one('SELECT value FROM layouts WHERE version_id=? AND source_hash IN (?,?)',(vid,layout_source_key(v),v['hash']))
            layout=cached['value'] if cached else {}
            for section in result['sections']:section['structure']=layout.get('sections',{}).get(str(section['n']),[])
            result['outline']=layout.get('outline',[])
        return result
    @app.get('/api/notes')
    def notes(book_id:str|None=None):return store.rows('SELECT * FROM notes '+('WHERE book_id=? ' if book_id else '')+'ORDER BY updated DESC',(book_id,) if book_id else ())
    @app.post('/api/notes')
    def add_note(body:dict):
        book(body['book_id']);kind=body.get('kind','annotation')
        if kind not in ['annotation','highlight','bookmark','book','region']:raise HTTPException(400,'记录类型无效')
        vid=body.get('version_id')
        if vid and not store.one('SELECT id FROM versions WHERE id=? AND book_id=?',(vid,body['book_id'])):raise HTTPException(400,'版本不属于这本书')
        nid=uid();store.run('INSERT INTO notes(id,book_id,version_id,kind,quote,note,page,anchor,color,important,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',(nid,body['book_id'],vid,kind,str(body.get('quote',''))[:30000],str(body.get('note',''))[:100000],body.get('page',1),json.dumps(body.get('anchor',{})),body.get('color','yellow'),body.get('important') is True,now(),now()))
        return store.one('SELECT * FROM notes WHERE id=?',(nid,))
    @app.patch('/api/notes/{nid}')
    def edit_note(nid:str,body:dict):
        n=store.one('SELECT * FROM notes WHERE id=?',(nid,))
        if not n:raise HTTPException(404,'记录不存在')
        with store.db() as d:
            revision=body.get('revision');fields={k:body[k] for k in ['note','color','important'] if k in body}
            if not fields:return n
            cur=d.execute('UPDATE notes SET '+','.join(k+'=?' for k in fields)+',revision=revision+1,updated=? WHERE id=? AND revision=?',(*fields.values(),now(),nid,revision))
            if cur.rowcount!=1:raise HTTPException(409,'记录已在其他设备修改；请复制当前内容并刷新后合并')
        return store.one('SELECT * FROM notes WHERE id=?',(nid,))
    @app.delete('/api/notes/{nid}')
    def delete_note(nid:str):store.run('DELETE FROM notes WHERE id=?',(nid,));return {'ok':True}
    @app.get('/api/progress/{vid}')
    def progress(vid:str):
        p=store.one('SELECT * FROM progress WHERE version_id=?',(vid,));return p['position'] if p else {}
    @app.put('/api/progress/{vid}')
    def save_progress(vid:str,body:dict):
        v=store.one('SELECT * FROM versions WHERE id=?',(vid,))
        if not v:raise HTTPException(404,'版本不存在')
        completed=body.get('completed') is True
        restart=body.get('restart') is True
        if restart and completed:raise HTTPException(422,'无法同时重新阅读和标为已读')
        position={key:value for key,value in body.items() if key not in ('completed','restart')}
        with store.db() as d:
            d.execute('INSERT OR REPLACE INTO progress VALUES(?,?,?)',(vid,json.dumps(position),now()))
            d.execute("UPDATE books SET status=CASE WHEN ? THEN 'finished' WHEN ? OR status='to_read' THEN 'reading' ELSE status END WHERE id=?",(completed,restart,v['book_id']))
        return position
    @app.get('/api/preferences')
    def preferences():
        from .preferences import validated_preferences
        p=store.one("SELECT value FROM preferences WHERE key='reader'");return validated_preferences(p['value'] if p else {},strict=False)
    @app.patch('/api/preferences')
    def save_preferences(body:dict):
        from .preferences import validated_preferences
        try:patch=validated_preferences(body)
        except ValueError as e:raise HTTPException(400,str(e))
        value={**preferences(),**patch};store.run("INSERT OR REPLACE INTO preferences VALUES('reader',?)",(json.dumps(value),));return value
    def ordered_shelves(d):
        rows=[{**dict(r),'book_ids':json.loads(r['book_ids'])} for r in d.execute('SELECT * FROM shelves ORDER BY rowid')]
        saved=d.execute("SELECT value FROM preferences WHERE key='shelf_order'").fetchone()
        order=json.loads(saved['value']) if saved else []
        ranks={sid:i for i,sid in enumerate(order)}
        return sorted(rows,key=lambda s:ranks.get(s['id'],len(ranks)))
    @app.get('/api/shelves')
    def shelves():
        with store.db() as d:return ordered_shelves(d)
    @app.post('/api/shelves')
    def add_shelf(body:dict):
        if not body.get('name','').strip():raise HTTPException(400,'请填写书单名称')
        sid=uid();store.run('INSERT INTO shelves VALUES(?,?,?)',(sid,body['name'][:100],json.dumps(body.get('book_ids',[]))));return store.one('SELECT * FROM shelves WHERE id=?',(sid,))
    @app.put('/api/shelves/order')
    def reorder_shelves(body:dict):
        ids=body.get('ids');expected=body.get('expected_ids')
        if any(not isinstance(items,list) or any(not isinstance(i,str) or not i for i in items) or len(items)!=len(set(items)) for items in [ids,expected]):raise HTTPException(400,'书单排序无效')
        if set(ids)!=set(expected):raise HTTPException(400,'排序必须包含全部书单，且不能重复')
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE')
            if expected!=[s['id'] for s in ordered_shelves(d)]:raise HTTPException(409,'书单已更新，已重新载入，请再次排序')
            d.execute("INSERT OR REPLACE INTO preferences VALUES('shelf_order',?)",(json.dumps(ids),))
            return ordered_shelves(d)
    @app.patch('/api/shelves/{sid}/name')
    def rename_shelf(sid:str,body:dict):
        name=body.get('name')
        if not isinstance(name,str) or not 1<=len(name.strip())<=100:raise HTTPException(400,'请填写1至100个字符的书单名称')
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE')
            if not d.execute('SELECT id FROM shelves WHERE id=?',(sid,)).fetchone():raise HTTPException(404,'书单已不存在，请刷新后重试')
            d.execute('UPDATE shelves SET name=? WHERE id=?',(name.strip(),sid))
            row=d.execute('SELECT * FROM shelves WHERE id=?',(sid,)).fetchone()
            return {**dict(row),'book_ids':json.loads(row['book_ids'])}
    @app.put('/api/shelves/{sid}')
    def change_shelf(sid:str,body:dict):
        ids=body.get('book_ids');name=body.get('name')
        if not isinstance(ids,list) or any(not isinstance(i,str) for i in ids) or not isinstance(name,str) or not name.strip():raise HTTPException(400,'书单内容无效')
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE');s=d.execute('SELECT * FROM shelves WHERE id=?',(sid,)).fetchone()
            if not s:raise HTTPException(404,'书单不存在')
            current=json.loads(s['book_ids'])
            if len(ids)!=len(set(ids)) or set(ids)!=set(current):raise HTTPException(409,'书单内容已更新，请刷新后重试；新增图书请使用加入书单操作')
            d.execute('UPDATE shelves SET name=?,book_ids=? WHERE id=?',(name[:100],json.dumps(ids),sid))
        return {'ok':True}
    @app.put('/api/shelves/{sid}/books/order')
    def save_shelf_book_order(sid:str,body:dict):
        order=body.get('book_ids');expected=body.get('expected_ids')
        for ids in (order,expected):
            if not isinstance(ids,list) or any(not isinstance(i,str) or not i for i in ids) or len(set(ids))!=len(ids):
                raise HTTPException(400,'书单顺序无效')
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE')
            shelf=d.execute('SELECT * FROM shelves WHERE id=?',(sid,)).fetchone()
            if not shelf:raise HTTPException(404,'书单不存在')
            current=json.loads(shelf['book_ids'])
            if current!=expected or set(order)!=set(current):raise HTTPException(409,'书单成员或顺序已更新，请载入最新顺序后再编辑。')
            hidden=d.execute('''SELECT j.key FROM json_each(?) j
                LEFT JOIN books b ON b.id=j.value LEFT JOIN removed_books r ON r.book_id=b.id
                WHERE b.id IS NULL OR r.book_id IS NOT NULL''',(shelf['book_ids'],))
            if any(order[r['key']]!=current[r['key']] for r in hidden):raise HTTPException(409,'部分图书已移出书库，请载入最新顺序后再编辑。')
            d.execute('UPDATE shelves SET book_ids=? WHERE id=?',(json.dumps(order),sid))
            return {**dict(shelf),'book_ids':order}
    @app.post('/api/shelves/{sid}/move')
    def move_shelf_book(sid:str,body:dict):
        bid=body.get('book_id');direction=body.get('direction')
        if not isinstance(bid,str) or type(direction) is not int or direction not in [-1,1]:raise HTTPException(400,'排序操作无效')
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE');s=d.execute('SELECT * FROM shelves WHERE id=?',(sid,)).fetchone()
            if not s:raise HTTPException(404,'书单不存在')
            ids=json.loads(s['book_ids'])
            if bid not in ids:raise HTTPException(404,'图书已不在此书单中，请刷新后重试')
            i=ids.index(bid);j=i+direction
            if 0<=j<len(ids):
                ids[i],ids[j]=ids[j],ids[i]
                d.execute('UPDATE shelves SET book_ids=? WHERE id=?',(json.dumps(ids),sid))
        return store.one('SELECT * FROM shelves WHERE id=?',(sid,))
    @app.post('/api/shelves/{sid}/books')
    def add_shelf_books(sid:str,body:dict):
        ids=body.get('book_ids')
        if not isinstance(ids,list) or not 1<=len(ids)<=500 or any(not isinstance(i,str) or not i for i in ids):raise HTTPException(400,'请选择1至500本图书')
        ids=list(dict.fromkeys(ids))
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE');append_shelf_in_db(d,sid,ids)
        return store.one('SELECT * FROM shelves WHERE id=?',(sid,))
    @app.delete('/api/shelves/{sid}')
    def remove_shelf(sid:str):store.run('DELETE FROM shelves WHERE id=?',(sid,));return {'ok':True}
    @app.get('/api/jobs')
    def jobs():return store.rows('SELECT * FROM jobs ORDER BY created DESC LIMIT 100')
    @app.get('/api/jobs/center')
    def job_center(archive_page:int=Query(1,ge=1),archive_size:int=Query(10,ge=1,le=50),include_archive:bool=False):
        from .job_center import center
        return center(store,archive_page,archive_size,include_archive)
    @app.get('/api/jobs/{jid}/children')
    def job_children(jid:str,page:int=Query(1,ge=1),page_size:int=Query(20,ge=1,le=50)):
        from .job_center import children
        try:return children(store,jid,page,page_size)
        except ValueError as error:raise HTTPException(404,str(error))
    @app.post('/api/jobs')
    def add_job(body:dict):
        typ=body.get('type','ocr');v=None
        if typ not in ['ocr','scan','layout']:raise HTTPException(400,'任务类型无效')
        if standalone_web and typ=='scan':raise HTTPException(400,'网站仅支持上传或通过公开链接导入，请使用图书发布工作台')
        if typ=='ocr':
            v=store.one('SELECT * FROM versions WHERE id=?',(body.get('version_id'),))
            if not v or v['format']!='pdf':raise HTTPException(400,'只有 PDF 可以文字识别')
            a=body.get('start_page') or 1;b=body.get('end_page') or v['pages']
            if not 1<=a<=b<=v['pages']:raise HTTPException(400,'页码范围无效')
        elif typ=='layout':
            v=store.one('SELECT * FROM versions WHERE id=?',(body.get('version_id'),))
            if not v or store.one('SELECT 1 FROM removed_books WHERE book_id=?',(v['book_id'],)):
                raise HTTPException(404,'版本不存在或图书已移出')
            from .structure import queue_layout
            queue_layout(store,v)
            job=store.one("SELECT id FROM jobs WHERE type='layout' AND version_id=? ORDER BY created DESC LIMIT 1",(v['id'],))
            return {'id':job['id'] if job else None}
        elif not roots:raise HTTPException(400,'尚未授权 NAS 文档根目录，请先到飞牛应用设置中配置')
        elif not store.rows('SELECT id FROM directories'):raise HTTPException(400,'请先在设置中添加文档目录')
        jid=uid()
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE')
            if v and d.execute('SELECT 1 FROM removed_books WHERE book_id=?',(v['book_id'],)).fetchone():
                raise HTTPException(404,'图书已移出，请先恢复')
            d.execute('INSERT INTO jobs(id,type,version_id,start_page,end_page,total,created,updated) VALUES(?,?,?,?,?,?,?,?)',
                      (jid,typ,body.get('directory_id') if typ=='scan' else body.get('version_id'),body.get('start_page'),body.get('end_page'),
                       (body.get('end_page') or v['pages'])-(body.get('start_page') or 1)+1 if v else 0,now(),now()))
        return {'id':jid}
    @app.post('/api/jobs/{jid}/{action}')
    def job_action(jid:str,action:str):
        j=store.one('SELECT * FROM jobs WHERE id=?',(jid,))
        if not j or standalone_web and j['type']=='scan':raise HTTPException(404,'任务不存在')
        if action=='cancel':
            with store.db() as db:
                db.execute('BEGIN IMMEDIATE')
                db.execute("UPDATE jobs SET cancel=1,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,updated=? WHERE id=?",(now(),jid))
                if j['type']=='scan':db.execute("UPDATE jobs SET cancel=1,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,updated=? WHERE parent_id=? AND status IN ('queued','running')",(now(),jid))
        elif action=='retry' and j['status'] in ['failed','cancelled']:
            if j['type']=='scan':
                new_id=uid();store.run("INSERT INTO jobs(id,type,version_id,created,updated) VALUES(?,'scan',?,?,?)",(new_id,j['version_id'],now(),now()))
                return {'ok':True,'id':new_id}
            with store.db() as d:
                if not d.execute("""UPDATE jobs SET cancel=0,status='queued',detail='',progress=0,updated=? WHERE id=?
                    AND NOT EXISTS (SELECT 1 FROM versions v JOIN removed_books r ON r.book_id=v.book_id
                                    WHERE v.id=jobs.version_id)""",(now(),jid)).rowcount:
                    raise HTTPException(404,'任务不存在或图书已移出')
        else:raise HTTPException(400,'当前状态不能执行此操作')
        return {'ok':True}
    @app.post('/api/activity')
    def activity(body:dict):
        v=store.one('SELECT * FROM versions WHERE id=? AND book_id=?',(body.get('version_id'),body.get('book_id')))
        if not v:raise HTTPException(400,'阅读版本无效')
        try:a=dt(body['start']);b=dt(body['end'])
        except (ValueError,KeyError):raise HTTPException(400,'阅读时间格式无效')
        if not 0<(b-a).total_seconds()<=35 or b.timestamp()>time.time()+300:raise HTTPException(400,'单次确认时段应为 0–35 秒，且不能在未来')
        words=max(0,min(1000,int(body.get('words',0))))
        with store.db() as d:
            d.execute('INSERT OR IGNORE INTO intervals VALUES(?,?,?,?,?,?)',(body['id'],v['book_id'],v['id'],a.isoformat(),b.isoformat(),time.time_ns()))
            candidates=body.get('exposures',[])[:100]
            if words and body.get('anchor'):candidates=[*candidates,{'anchor':body['anchor'],'words':words}]
            for entry in candidates:
                count=max(0,min(1000,int(entry.get('words',0))))
                if count and entry.get('anchor'):d.execute('INSERT OR IGNORE INTO exposures VALUES(?,?,?,?,?)',(v['id'],str(entry['anchor'])[:1000],v['book_id'],count,b.isoformat()))
        return {'ok':True}
    @app.get('/api/statistics')
    def statistics(start:str|None=None,end:str|None=None,book_id:str|None=None,tz:str='Asia/Shanghai'):
        end=end or date.today().isoformat();start=start or (date.today()-timedelta(days=29)).isoformat()
        try:
            if (date.fromisoformat(end)-date.fromisoformat(start)).days not in range(0,3661):raise ValueError()
            intervals=store.rows('SELECT * FROM intervals');exposures=store.rows('SELECT * FROM exposures')
            data=summarize(intervals,exposures,start,end,tz)
            if book_id:data=summarize([r for r in intervals if r['book_id']==book_id],[r for r in exposures if r['book_id']==book_id],start,end,tz)
        except (ValueError,KeyError):raise HTTPException(400,'日期或时区无效，单次查询最多十年')
        data['titles']={b['id']:b['title'] for b in store.rows('SELECT id,title FROM books')}
        data['coverage']=store.rows('SELECT book_id,sum(text_pages) text_pages,sum(pages) pages FROM versions WHERE book_id IS NOT NULL GROUP BY book_id')
        data['updated']=now();return data
    @app.get('/api/config')
    def config():return {'library_roots':[str(p) for p in roots],'library_display_roots':[display_path(p) for p in roots],'ocr_languages':os.getenv('OCR_LANGUAGES','chi_sim+eng'),'data_dir':str(store.root)}
    @app.get('/api/filesystem')
    def filesystem(path:str|None=None):
        if not path:return {'path':None,'parent':None,'directories':[{'path':str(p),'display_path':display_path(p),'name':display_path(p)} for p in roots if p.is_dir()]}
        p=directory_path(path);children=[]
        try:
            for c in sorted(p.iterdir(),key=lambda x:x.name.casefold()):
                if c.is_dir() and not c.name.startswith('.') and any(c.resolve().is_relative_to(r) for r in roots):children.append({'name':c.name,'path':str(c),'display_path':display_path(c)})
        except PermissionError:raise HTTPException(403,'无权浏览此目录，请检查飞牛目录授权')
        parent=str(p.parent) if any(p.parent.is_relative_to(r) for r in roots) else None
        return {'path':str(p),'display_path':display_path(p),'parent':parent,'directories':children}
    @app.get('/api/directories')
    def directories():return [{**r,'display_path':display_path(r['path']),'available':Path(r['path']).is_dir()} for r in store.rows('SELECT * FROM directories ORDER BY created')]
    @app.post('/api/directories')
    def add_directory(body:dict):
        p=directory_path(body.get('path',''));existing=store.one('SELECT * FROM directories WHERE path=?',(str(p),))
        if existing:return existing
        did=uid();store.run('INSERT INTO directories VALUES(?,?,?,?,?)',(did,str(p),str(body.get('name') or p.name)[:100],bool(body.get('recursive',True)),now()))
        return store.one('SELECT * FROM directories WHERE id=?',(did,))
    @app.delete('/api/directories/{did}')
    def delete_directory(did:str):store.run('DELETE FROM directories WHERE id=?',(did,));return {'ok':True,'detail':'已移除扫描目录，原文件、图书记录与笔记均保留'}
    backup_tables=['books','versions','pages','notes','progress','shelves','preferences','intervals','exposures','directories','removed_books','layouts','wishlist']
    @app.get('/api/backup')
    def backup():
        with store.db() as d:
            d.execute('BEGIN')
            tables={t:[dict(r) for r in d.execute('SELECT * FROM '+t)] for t in backup_tables}
            tables['manual_covers']=backup_manual_covers(d)
            return {'schema':1,'created':now(),'tables':tables}
    @app.post('/api/restore')
    def restore(body:dict):
        if body.get('schema')!=1 or not isinstance(body.get('tables'),dict):raise HTTPException(400,'不支持此备份格式')
        try:
            with store.db() as d:
                # Merge retains the target's canonical text, including older
                # OCR results under the same original-file hash. Source-layout
                # rows from a different snapshot cannot safely follow it.
                d.execute('BEGIN IMMEDIATE')
                retained_versions={r[0] for r in d.execute('SELECT id FROM versions UNION SELECT version_id FROM pages')}
                for t in backup_tables:
                    columns=[r[1] for r in d.execute('PRAGMA table_info('+t+')')]
                    for row in body['tables'].get(t,[]):
                        if t=='books' and isinstance(row,dict):row={**dict.fromkeys(BOOK_TEXT_COLUMNS,''),**row}
                        if set(row)!=set(columns):raise ValueError('备份字段不匹配')
                        if t=='layouts' and row['version_id'] in retained_versions:continue
                        d.execute('INSERT OR IGNORE INTO '+t+'('+','.join(columns)+') VALUES('+','.join('?' for _ in columns)+')',[row[k] for k in columns])
                restore_manual_covers(d,body['tables'].get('manual_covers',[]))
                reconcile_wishlist(d)
        except (ValueError,sqlite3.Error):raise HTTPException(400,'备份内容不完整，未导入；请检查文件')
        return {'ok':True,'detail':'已合并恢复，现有同 ID 记录保留；原书文件需保持在授权目录'}
    static=Path(__file__).resolve().parents[2]/'frontend'/'dist'
    if (static/'index.html').is_file():
        from .web_seo import install_seo_routes, render_shell, site_origin
        public_base=os.getenv('PUBLIC_BASE_URL','')
        template=(static/'index.html').read_text(encoding='utf-8')
        app.mount('/assets',ReaderAssets(directory=static/'assets'),name='assets')
        install_seo_routes(app,store,template,public_base)
        @app.api_route('/{path:path}',methods=['GET','HEAD'],include_in_schema=False)
        def frontend(path:str):
            if path.startswith('api/'):raise HTTPException(404,'接口不存在，请重新打开应用或检查版本')
            p=(static/path).resolve()
            if p==static/'index.html':
                from fastapi.responses import RedirectResponse
                return RedirectResponse('/',status_code=301)
            if p.is_relative_to(static.resolve()) and p.is_file():return FileResponse(p)
            if site_origin(public_base):
                return render_shell(template,title='页面不存在',heading='页面不存在',
                                    description='请返回首页或浏览图书目录。',indexable=False,status=404)
            return FileResponse(static/'index.html',headers={'X-Robots-Tag':'noindex'})
    from .webapp import install_web
    install_web(app,store,roots,standalone_web=standalone_web)
    return app

app=create_app(start_worker=True,standalone_web=os.getenv('READER_WEB_ONLY')=='1')
