import hashlib,json,zipfile,posixpath,re,stat
from pathlib import Path
from functools import lru_cache
from xml.etree import ElementTree as ET
from pypdf import PdfReader
from bs4 import BeautifulSoup
from charset_normalizer import from_bytes
from .storage import uid,now
from .source_metadata import pdf_description, epub_description
from .wishlist import edition_key,reconcile_wishlist,source_isbn
from .web_defaults import DEFAULT_PREVIEW_PAGES

SUPPORTED={'.pdf','.epub','.txt','.md','.markdown','.zip'}

def sha(path):
    h=hashlib.sha256()
    with path.open('rb') as f:
        while data:=f.read(1024*1024):h.update(data)
    return h.hexdigest()


class VersionFileError(Exception):
    def __init__(self,status,detail):
        super().__init__(detail);self.status=status;self.detail=detail


@lru_cache(maxsize=256)
def _verified_hash(path,signature):
    # Reuse verification for PDF range requests; replacing/remounting a file
    # changes the device/inode, size, mtime or ctime and invalidates this key.
    return sha(Path(path))


def _source_file(store,version,roots):
    source=Path(version['path']).resolve()
    bounds=[Path(r).resolve() for r in roots]+[(store.root/'uploads').resolve()]
    if not any(source.is_relative_to(r) for r in bounds):
        raise VersionFileError(403,'原文件不在当前授权目录；请挂载原文档目录或重新扫描。原有记录与笔记已保留。')
    try:
        info=source.stat()
        if not stat.S_ISREG(info.st_mode):raise FileNotFoundError()
    except (OSError,ValueError) as e:
        raise VersionFileError(404,'原文件暂不可访问，请检查 NAS 挂载与目录权限；原有记录与笔记已保留。') from e
    return source,info


def check_indexed_source(store,version,roots):
    # This is only an availability hint for text already stored in pages.
    # Never use it to serve source bytes: those require version_file's hash.
    if version.get('derived'):
        derived=Path(version['derived']).resolve()
        if derived.is_relative_to((store.root/'derived').resolve()) and derived.is_file():return
    _source_file(store,version,roots)


def version_file(store,version,roots,prefer_derived=True,*,max_size=None,mark_unavailable=True):
    cache_root=(store.root/'derived').resolve()
    if prefer_derived and version.get('derived'):
        derived=Path(version['derived']).resolve()
        if derived.is_relative_to(cache_root) and derived.is_file():return derived
    source,info=_source_file(store,version,roots)
    if max_size is not None and info.st_size>max_size:
        raise VersionFileError(413,'原文件过大，无法生成封面')
    try:
        signature=(info.st_dev,info.st_ino,info.st_size,info.st_mtime_ns,info.st_ctime_ns)
        digest=_verified_hash(str(source),signature)
        after=source.stat()
        stable=signature==(after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns)
    except (OSError,ValueError) as e:
        raise VersionFileError(404,'原文件暂不可访问，请检查 NAS 挂载与目录权限；原有记录与笔记已保留。') from e
    if not stable or digest!=version['hash']:
        if mark_unavailable:store.run('UPDATE versions SET available=0 WHERE id=?',(version['id'],))
        raise VersionFileError(409,'此路径的文件内容已改变，请重新扫描目录。旧版记录与笔记已保留，不会关联到替换后的文件。')
    return source

def extract(path,fmt):
    meta={};sections=[]
    if fmt=='pdf':
        pdf=PdfReader(path)
        if pdf.is_encrypted and not pdf.decrypt(''):raise ValueError('PDF 已加密，无法提取文字')
        m=pdf.metadata or {}
        meta={'title':str(m.get('/Title') or '').strip(),'author':str(m.get('/Author') or '').strip(),
              'publisher':str(m.get('/Publisher') or '').strip(),'description':pdf_description(pdf,m)}
        meta['isbn']=source_isbn(m.get('/ISBN'))
        for i,p in enumerate(pdf.pages):sections.append({'n':i,'title':f'原第 {i+1} 页','text':p.extract_text() or ''})
    elif fmt=='epub':
        with zipfile.ZipFile(path) as z:
            if sum(i.file_size for i in z.infolist())>400*1024*1024:raise ValueError('EPUB 解压体积超过限制')
            container=ET.fromstring(z.read('META-INF/container.xml'))
            opf=next(e.attrib['full-path'] for e in container.iter() if e.tag.endswith('rootfile'))
            root=ET.fromstring(z.read(opf));base=posixpath.dirname(opf)
            meta['description']=epub_description(root)
            for name,key in [('title','title'),('creator','author'),('publisher','publisher'),('date','year')]:
                values=[e.text for e in root.iter() if e.tag.endswith('}'+name) and e.text]
                if values:meta[key]='、'.join(values)
            isbn_codes={code for e in root.iter() if e.tag.endswith('}identifier') and (code:=source_isbn(e.text))}
            if isbn_codes and len({edition_key(code) for code in isbn_codes})==1:
                meta['isbn']=edition_key(next(iter(isbn_codes)))
            entries={e.attrib['id']:e.attrib.get('href','') for e in root.iter() if e.tag.endswith('}item')}
            for e in root.iter():
                if e.tag.endswith('}itemref'):
                    name=posixpath.normpath(posixpath.join(base,entries.get(e.attrib['idref'],'')))
                    soup=BeautifulSoup(z.read(name),'html.parser')
                    for el in soup(['script','style','iframe','object']):el.decompose()
                    heading=soup.find(['h1','h2','title']);content=soup.get_text('\n',strip=True)
                    sections.append({'n':len(sections),'title':heading.get_text(strip=True) if heading else f'第 {len(sections)+1} 节','text':content})
    else:
        raw=path.read_bytes()
        try:content=raw.decode('utf-8-sig')
        except UnicodeDecodeError:
            match=from_bytes(raw).best();content=str(match) if match else raw.decode('gb18030',errors='replace')
        parts=re.split(r'(?m)(?=^(?:第[一二三四五六七八九十百\d]+[章节部]|#{1,3} ))',content)
        for part in parts:
            if not part.strip():continue
            # Bound section size to keep long TXT books responsive.
            for offset in range(0,len(part),24000):
                chunk=part[offset:offset+24000]
                sections.append({'n':len(sections),'title':chunk.splitlines()[0][:64] or '正文','text':chunk})
    return meta,sections

def import_file(store,path,roots=None,*,parent_id=None,original_name=None,report=None,draft_access_mode=None):
    from .covers import import_cover, save_import_cover

    path=Path(path).resolve();ext=path.suffix.lower()
    if ext not in SUPPORTED:return None
    digest=sha(path)
    store.run('UPDATE versions SET available=0 WHERE path=? AND hash<>?',(str(path),digest))
    existing=store.one('SELECT * FROM versions WHERE hash=?',(digest,))
    if existing:
        if report is not None and existing['book_id'] and store.one(
                'SELECT 1 FROM removed_books WHERE book_id=?', (existing['book_id'],)):
            report['import_status']='duplicate'
            return existing['book_id']
        old=Path(existing['path'])
        bounds=None if roots is None else [Path(r).resolve() for r in roots]+[(store.root/'uploads').resolve()]
        try:valid=(bounds is None or any(old.resolve().is_relative_to(r) for r in bounds)) and old.is_file() and (old==path or sha(old)==digest)
        except OSError:valid=False
        meta,sections,jpeg={},[],None
        if existing['format']=='pdf' and existing['book_id'] and existing['pages']==0 and existing['error']:
            try:meta,sections=extract(path,'pdf')
            except Exception:
                # Keep the original error and metadata if the same file still cannot be read.
                pass
            if sections:
                jpeg=import_cover(path,'pdf')
                if sha(path)!=digest:raise ValueError('导入期间原文件已改变，请重试')
        repaired=False
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE')
            d.execute('UPDATE versions SET path=?,available=1 WHERE id=?',(str(old if valid else path),existing['id']))
            if sections and d.execute("""UPDATE versions SET pages=?,text_pages=?,error='' WHERE id=?
                 AND pages=0 AND error=? AND NOT EXISTS(SELECT 1 FROM pages WHERE version_id=versions.id)""",
                 (len(sections),sum(bool(s['text'].strip()) for s in sections),existing['id'],existing['error'])).rowcount:
                d.executemany('INSERT INTO pages VALUES(?,?,?,?)',[(existing['id'],s['n'],s['title'],s['text']) for s in sections])
                d.execute("""UPDATE books SET author=COALESCE(NULLIF(author,''),?),publisher=COALESCE(NULLIF(publisher,''),?),
                             isbn=COALESCE(NULLIF(isbn,''),?),description=COALESCE(NULLIF(description,''),?),
                             updated=? WHERE id=?""",
                          (meta.get('author',''),meta.get('publisher',''),meta.get('isbn',''),meta.get('description',''),now(),existing['book_id']))
                save_import_cover(d,existing['id'],'pdf',jpeg)
                repaired=True
            if parent_id is None and (repaired or not existing['available']) and existing['book_id']:reconcile_wishlist(d)
        if repaired:
            from .structure import queue_layout
            queue_layout(store,existing,refresh=True,parent_id=parent_id)
        if report is not None:report['import_status']='recovered' if repaired else 'duplicate'
        return existing['book_id']
    fmt=ext.lstrip('.');bid=None if fmt=='zip' else uid();vid=uid();meta={};sections=[];error=''
    if fmt!='zip':
        try:meta,sections=extract(path,fmt)
        except Exception as e:error=str(e)[:600]
    jpeg=import_cover(path,fmt) if bid and not error else None
    with store.db() as d:
        if bid:
            year=str(meta.get('year',''))[:4];year=int(year) if year.isdigit() else None
            stem=Path(original_name.replace('\\','/')).stem.strip()[:240] if original_name else path.stem
            d.execute('INSERT INTO books(id,title,author,publisher,year,isbn,description,created,updated) VALUES(?,?,?,?,?,?,?,?,?)',(bid,meta.get('title') or stem or path.stem,meta.get('author',''),meta.get('publisher',''),year,meta.get('isbn',''),meta.get('description',''),now(),now()))
            if draft_access_mode is not None:
                d.execute('INSERT INTO web_book_policies(book_id,access_mode,published,preview_pages) VALUES(?,?,0,?)',
                          (bid,draft_access_mode,DEFAULT_PREVIEW_PAGES))
        d.execute('INSERT INTO versions(id,book_id,hash,path,format,pages,text_pages,error,created) VALUES(?,?,?,?,?,?,?,?,?)',(vid,bid,digest,str(path),fmt,len(sections) if fmt=='pdf' else 0,sum(bool(s['text'].strip()) for s in sections),error,now()))
        d.executemany('INSERT INTO pages VALUES(?,?,?,?)',[(vid,s['n'],s['title'],s['text']) for s in sections])
        save_import_cover(d,vid,fmt,jpeg)
        if bid and not error and parent_id is None:reconcile_wishlist(d)
    # Source typography is optional derived metadata. Keep import's canonical
    # text stable and perform the extra PDF/EPUB parsing in the serial worker.
    if bid and not error:
        from .structure import queue_layout
        queue_layout(store,{'id':vid,'hash':digest,'format':fmt},parent_id=parent_id)
    if report is not None:report['import_status']='new'
    return bid
