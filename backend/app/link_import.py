"""Import one remote edition into the web catalogue as an unpublished draft."""
import logging
from pathlib import Path
import re
import tempfile
import threading
import zipfile

from fastapi import HTTPException, Request
from pypdf import PdfReader

from .book_download import DownloadError, download_book, parse_address
from .covers import import_cover, save_import_cover
from .library import extract, sha
from .storage import now, uid
from .web_accounts import audit, require_admin
from .web_catalog import present_book
from .web_defaults import DEFAULT_PREVIEW_PAGES
from .wishlist import reconcile_wishlist


_slots = threading.BoundedSemaphore(2)
_log = logging.getLogger(__name__)
_text_formats = {'.txt': 'txt', '.md': 'md', '.markdown': 'md'}


def _text(value, limit=240):
    return ' '.join(str(value or '').split()).replace('\x00', '')[:limit]


def _looks_like_markup(head):
    head = head.removeprefix(b'\xef\xbb\xbf').lstrip()
    while head.startswith(b'<!--'):
        end = head.find(b'-->')
        if end == -1:
            return True
        head = head[end + 3:].lstrip()
    return bool(re.match(rb'(?:<!doctype\s+html|<html\b|<head\b|<body\b|<\?xml)', head, re.I))


def _file_format(path, filename, mime):
    with path.open('rb') as stream:
        head = stream.read(4096)
    if not head:
        raise HTTPException(422, '下载文件为空')
    if b'%PDF-' in head[:1024] and not _looks_like_markup(head):
        return 'pdf'
    if head.startswith(b'PK\x03\x04'):
        try:
            with zipfile.ZipFile(path) as archive:
                entries = archive.infolist()
                if (len(entries) > 16000 or len({entry.filename for entry in entries}) != len(entries)
                        or sum(entry.file_size for entry in entries) > 160 * 1024 * 1024
                        or any(entry.file_size > 24 * 1024 * 1024 or entry.flag_bits & 1 for entry in entries)):
                    raise ValueError
                entry = archive.getinfo('mimetype')
                if entry.file_size != len(b'application/epub+zip') or archive.read(entry) != b'application/epub+zip':
                    raise ValueError
                archive.getinfo('META-INF/container.xml')
        except (KeyError, OSError, ValueError, RuntimeError, zipfile.BadZipFile) as exc:
            raise HTTPException(422, '下载文件不是可导入的 EPUB，或解压后超过大小限制') from exc
        return 'epub'
    if _looks_like_markup(head) or mime in ('text/html', 'application/xhtml+xml', 'application/json'):
        raise HTTPException(422, '这个链接返回的是网页或接口，请复制图书文件的下载直链')
    text_format = _text_formats.get(Path(filename).suffix.lower(), {'text/plain': 'txt', 'text/markdown': 'md', 'text/x-markdown': 'md'}.get(mime))
    if text_format and mime in ('', 'text/plain', 'text/markdown', 'text/x-markdown', 'application/octet-stream') and not re.search(rb'[\x00-\x08\x0b\x0e-\x1f]', head):
        return text_format
    raise HTTPException(422, '无法识别下载的文件。链接导入支持 PDF、EPUB、TXT 和 Markdown')


def _pdf_metadata(path, meta):
    pdf = PdfReader(path)
    if pdf.is_encrypted:
        pdf.decrypt('')
    info = pdf.metadata or {}
    meta['publisher'] = _text(info.get('/Publisher'))
    try:
        xmp = pdf.xmp_metadata
        if xmp:
            # The document Info dictionary has priority when both sources exist.
            if not meta.get('title'):
                titles = xmp.dc_title or {}
                meta['title'] = titles.get('x-default') or next(iter(titles.values()), '')
            if not meta.get('author'):
                meta['author'] = '、'.join(xmp.dc_creator or [])
            if not meta['publisher']:
                meta['publisher'] = '、'.join(getattr(xmp, 'dc_publisher', None) or [])
    except Exception:
        pass  # An optional, malformed XMP block does not invalidate the edition.


def _lookup(db, digest):
    return db.execute('SELECT book_id,format FROM versions WHERE hash=? AND book_id IS NOT NULL', (digest,)).fetchone()


def _save(store, temp, filename, mime, actor, source_host, draft_access_mode):
    fmt = _file_format(temp, filename, mime)
    digest = sha(temp)
    with store.db() as db:
        if existing := _lookup(db, digest):
            return existing['book_id'], existing['format'], True
    try:
        meta, sections = extract(temp, fmt)
        if not sections:
            raise ValueError
        if fmt == 'pdf':
            _pdf_metadata(temp, meta)
        elif fmt == 'md':
            heading = re.match(r'^#{1,3}\s+(.+?)\s*#*\s*$', sections[0]['title'])
            if heading:
                meta['title'] = heading.group(1)
    except Exception as exc:
        raise HTTPException(422, '无法读取图书内容。请确认文件完整、未加密，且格式正确') from exc
    jpeg = import_cover(temp, fmt)
    bid, version = uid(), uid()
    destination = store.root / 'uploads' / (version + '.' + fmt)
    stamp = now()
    year = re.match(r'^[1-9][0-9]{3}', _text(meta.get('year')))
    moved = False
    try:
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            # The same bytes may have arrived in another import during parsing.
            if existing := _lookup(db, digest):
                return existing['book_id'], existing['format'], True
            temp.replace(destination)
            moved = True
            title = _text(meta.get('title')) or _text(Path(filename).stem) or '未命名图书'
            db.execute('INSERT INTO books(id,title,author,publisher,year,isbn,description,created,updated) VALUES(?,?,?,?,?,?,?,?,?)',
                       (bid, title, _text(meta.get('author')), _text(meta.get('publisher')),
                        int(year[0]) if year else None, meta.get('isbn', ''), meta.get('description', ''), stamp, stamp))
            db.execute('INSERT INTO versions(id,book_id,hash,path,format,pages,text_pages,created) VALUES(?,?,?,?,?,?,?,?)',
                       (version, bid, digest, str(destination), fmt, len(sections) if fmt == 'pdf' else 0,
                        sum(bool(section['text'].strip()) for section in sections), stamp))
            db.executemany('INSERT INTO pages(version_id,n,title,text) VALUES(?,?,?,?)',
                           [(version, s['n'], s['title'], s['text']) for s in sections])
            db.execute('INSERT INTO web_book_policies(book_id,access_mode,published,preview_pages) VALUES(?,?,0,?)',
                       (bid,draft_access_mode,DEFAULT_PREVIEW_PAGES))
            save_import_cover(db, version, fmt, jpeg)
            reconcile_wishlist(db)
            audit(db, actor, 'book.import_link', bid, {'host': source_host, 'format': fmt})
    except BaseException:
        if moved:
            destination.unlink(missing_ok=True)
        raise
    try:
        from .structure import queue_layout
        queue_layout(store, {'id': version, 'hash': digest, 'format': fmt})
    except Exception:
        _log.exception('Could not queue layout for imported edition %s', version)
    return bid, fmt, False


def import_from_link(store, actor, url, *, guard=None, byte_limit=None, consume=None, draft_access_mode='vip'):
    if not _slots.acquire(blocking=False):
        raise DownloadError(429, '有其他图书正在导入，请稍后重试')
    try:
        _, host, _ = parse_address(url)
        with tempfile.TemporaryDirectory(prefix='link-import-', dir=store.root) as directory:
            temp = Path(directory) / 'book.part'
            try:
                options = {'guard': guard, 'byte_limit': byte_limit} if guard is not None else {}
                filename, mime = download_book(url, temp, **options)
            finally:
                if consume is not None and temp.is_file():
                    consume(temp.stat().st_size)
            return _save(store, temp, filename, mime, actor, host, draft_access_mode)
    finally:
        _slots.release()


def install_link_import(app, store):
    @app.post('/api/admin/books/import-link')
    def import_link(body: dict, request: Request):
        user = require_admin(store, request)
        url = body.get('url')
        if not isinstance(url, str):
            raise HTTPException(422, '请输入图书下载链接')
        url = url.strip()
        try:
            bid, fmt, duplicate = import_from_link(store, user['id'], url)
            item = present_book(store, user, bid)
            return {**item, 'format': fmt, 'duplicate': duplicate}
        except DownloadError as exc:
            raise HTTPException(exc.status, str(exc)) from exc
