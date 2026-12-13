"""Public catalogue and server-enforced trial content delivery."""
from collections import defaultdict
import hashlib
import io
import json
import os
from pathlib import Path

from fastapi import HTTPException, Query, Request
from fastapi.responses import FileResponse, Response
from pypdf import PdfReader, PdfWriter

from .covers import cover_metadata
from .library import VersionFileError, check_indexed_source, version_file
from .pdf_runtime import PDFIUM_LOCK as _preview_lock
from .storage import unpack
from .web_accounts import audit, require_admin, require_user
from .web_book_grants import active_book_ids, has_book_grant
from .web_book_promotions import access_payload, effective_mode, parse_deadline, utc_iso, utc_now
from .web_defaults import DEFAULT_PREVIEW_PAGES
from .web_membership import membership

_DEFAULT_POLICY = {'access_mode': 'vip', 'published': 0, 'preview_pages': DEFAULT_PREVIEW_PAGES,
                   'preview_chars': 2000, 'free_until': None}
POLICY_FIELDS = frozenset(_DEFAULT_POLICY)
_IS_PUBLISHED = 'EXISTS (SELECT 1 FROM web_book_policies p WHERE p.book_id=books.id AND p.published=1)'
_IS_REMOVED = 'EXISTS (SELECT 1 FROM removed_books r WHERE r.book_id=books.id)'
_FILE_HEADERS = {'Cache-Control': 'private, no-store', 'Vary': 'Cookie'}
_PDF_CHUNK_LIMIT = 1024 * 1024


def _serve_reader_file(path, fmt, offset, size):
    if offset is None and size is None:
        return FileResponse(path, media_type='application/pdf' if fmt == 'pdf' else 'application/octet-stream', headers=_FILE_HEADERS)
    if fmt != 'pdf' or offset is None or size is None:
        raise HTTPException(422, '无效的 PDF 读取范围')
    with path.open('rb') as stream:
        stat = os.fstat(stream.fileno())
        if offset >= stat.st_size:
            raise HTTPException(416, 'PDF 读取范围超出文件长度')
        stream.seek(offset)
        data = stream.read(size)
    headers = {**_FILE_HEADERS,
               'X-Reader-PDF-Range': f'bytes {offset}-{offset + len(data)-1}/{stat.st_size}',
               'ETag': f'"{stat.st_ino:x}-{stat.st_ctime_ns:x}-{stat.st_mtime_ns:x}-{stat.st_size:x}"'}
    return Response(data, media_type='application/octet-stream', headers=headers)


def policy_for(store, bid):
    return store.one('SELECT * FROM web_book_policies WHERE book_id=?', (bid,)) or {'book_id': bid, **_DEFAULT_POLICY}


def validated_policy(current, fields):
    if set(fields) - POLICY_FIELDS:
        raise HTTPException(422, '图书权限字段无效')
    policy = {**_DEFAULT_POLICY, **current, **fields}
    if policy['access_mode'] not in ('free', 'vip') or type(policy['published']) not in (int, bool) or policy['published'] not in (0, 1):
        raise HTTPException(422, '请选择免费或 VIP，并设置发布状态')
    for key, upper in (('preview_pages', 100), ('preview_chars', 100000)):
        if type(policy[key]) is not int or not 1 <= policy[key] <= upper:
            raise HTTPException(422, '试读页数须为 1–100，试读字符数须为 1–100000')
    if policy['access_mode'] == 'free' and 'free_until' not in fields:
        policy['free_until'] = None
    if policy['free_until'] is not None:
        if policy['access_mode'] != 'vip':
            raise HTTPException(422, '限时免费结束后须恢复为 VIP')
        try:
            policy['free_until'] = parse_deadline(policy['free_until'])
        except (ValueError, OverflowError):
            raise HTTPException(422, '请选择有效的限时免费截止日期和时间') from None
        if ('free_until' in fields and policy['free_until'] != dict(current).get('free_until')
                and policy['free_until'] <= utc_iso(utc_now())):
            raise HTTPException(422, '限时免费截止时间必须晚于现在')
        policy['preview_pages'] = DEFAULT_PREVIEW_PAGES
    return policy


def write_policy(db, bid, policy):
    db.execute('''INSERT INTO web_book_policies(book_id,access_mode,published,preview_pages,preview_chars,free_until) VALUES(?,?,?,?,?,?)
                  ON CONFLICT(book_id) DO UPDATE SET access_mode=excluded.access_mode,published=excluded.published,
                  preview_pages=excluded.preview_pages,preview_chars=excluded.preview_chars,free_until=excluded.free_until''',
               (bid, policy['access_mode'], int(policy['published']), policy['preview_pages'], policy['preview_chars'],
                policy['free_until']))


def authorized_book(store, user, bid):
    book = store.one('SELECT * FROM books WHERE id=?', (bid,))
    if not book:
        raise HTTPException(404, '图书不存在或尚未发布')
    if user['role'] != 'admin' and (
        not policy_for(store, bid)['published']
        or store.one('SELECT 1 FROM removed_books WHERE book_id=?', (bid,))
    ):
        raise HTTPException(404, '图书不存在或尚未发布')
    return book


def book_access(store, user, bid):
    policy = policy_for(store, bid)
    mode = effective_mode(policy, utc_iso(utc_now()))
    admin = user['role'] == 'admin'
    privileged = admin or (mode == 'vip' and
        (has_book_grant(store, user['id'], bid) or membership(store, user['id'])['active']))
    return access_payload(policy, mode, privileged, show_expired=admin)


def safe_version(version, user, access):
    version = dict(version)
    version['filename'] = Path(version.get('path', '')).name
    if not access['can_read_full'] and version['format'] == 'pdf':
        version['pages'] = min(version['pages'], access['preview_pages'])
        version['text_pages'] = min(version['text_pages'], access['preview_pages'])
    if user['role'] != 'admin':
        version['path'] = ''
        version.pop('derived', None)
        version.pop('hash', None)
        version['error'] = '原文件暂不可访问' if version.get('error') else ''
    return version


def _book_payload(book, user, versions, access, state, progress, removed, cover):
    book['versions'] = [safe_version(v, user, access) for v in versions]
    book['favorite'] = bool(state.get('favorite', False))
    book['read_later_at'] = state.get('read_later_at')
    book['status'] = state.get('status', 'to_read')
    book['progress'] = max((p for p in progress if p), key=lambda p: p.get('updated', ''), default=None)
    book['removed'] = removed
    book['access'] = access
    book['cover'] = cover or {'state': 'missing'}
    return book


def present_book(store, user, bid):
    from .web_personal import get_personal
    book = authorized_book(store, user, bid)
    access = book_access(store, user, bid)
    versions = store.rows('SELECT * FROM versions WHERE book_id=? ORDER BY created,id', (bid,))
    state = get_personal(store, user['id'], 'book_state', bid, {})
    progress = [get_personal(store, user['id'], 'progress', v['id']) for v in versions]
    removed = bool(store.one('SELECT 1 FROM removed_books WHERE book_id=?', (bid,)))
    with store.db() as db:
        cover = cover_metadata(db, ' WHERE books.id=?', (bid,)).get(bid)
    return _book_payload(book, user, versions, access, state, progress, removed, cover)


def _present_catalog(store, user, *, include_removed=False, removed=False):
    """Load one authorized metadata snapshot with no per-book DB connections."""
    admin = user['role'] == 'admin'
    if removed and not admin:
        return []
    scope = []
    if not admin:
        scope.append(_IS_PUBLISHED)
    if removed:
        scope.append(_IS_REMOVED)
    elif not include_removed or not admin:
        scope.append('NOT ' + _IS_REMOVED)
    where = ' WHERE ' + ' AND '.join(scope) if scope else ''
    with store.db() as db:
        db.execute('BEGIN')
        metadata = [unpack(row) for row in db.execute(f"""SELECT books.*,
                p.access_mode AS policy_mode,p.published AS policy_published,
                p.preview_pages AS policy_pages,p.preview_chars AS policy_chars,p.free_until AS policy_free_until,
                {_IS_REMOVED} AS is_removed
                FROM books LEFT JOIN web_book_policies p ON p.book_id=books.id
                {where} ORDER BY books.created DESC,books.id""")]
        if not metadata:
            return []
        can_read_vip = admin or membership(store, user['id'], db=db)['active']
        granted = set() if can_read_vip else active_book_ids(db, user['id'])
        versions = defaultdict(list)
        version_ids = set()
        for row in db.execute(f"""SELECT v.* FROM versions v JOIN books ON books.id=v.book_id
                                 {where} ORDER BY v.book_id,v.created,v.id"""):
            versions[row['book_id']].append(unpack(row))
            version_ids.add(row['id'])
        book_ids = {row['id'] for row in metadata}
        personal = {'book_state': {}, 'progress': {}}
        for row in db.execute("""SELECT kind,key,value FROM web_personal
                                 WHERE user_id=? AND kind IN ('book_state','progress')""", (user['id'],)):
            ids = book_ids if row['kind'] == 'book_state' else version_ids
            if row['key'] in ids and isinstance(value := unpack(row)['value'], dict):
                personal[row['kind']][row['key']] = value
        covers = cover_metadata(db, where)
    result = []
    stamp = utc_iso(utc_now())
    for book in metadata:
        bid = book['id']
        mode = book.pop('policy_mode')
        policy = {'access_mode': mode, 'published': book.pop('policy_published'),
                  'preview_pages': book.pop('policy_pages'), 'preview_chars': book.pop('policy_chars'),
                  'free_until': book.pop('policy_free_until')}
        if mode is None:
            policy = _DEFAULT_POLICY
        access = access_payload(policy, effective_mode(policy, stamp), can_read_vip or bid in granted, show_expired=admin)
        book_versions = versions[bid]
        result.append(_book_payload(book, user, book_versions, access, personal['book_state'].get(bid, {}),
                                    (personal['progress'].get(v['id']) for v in book_versions),
                                    bool(book.pop('is_removed')), covers.get(bid)))
    return result


def install_catalog_routes(app, store, roots):
    @app.get('/api/books')
    def books(request: Request, include_removed: bool = False, removed: bool = False):
        user = require_user(store, request)
        result = _present_catalog(store, user, include_removed=include_removed, removed=removed)
        active = [b for b in result if not b['removed']]
        return {'books': result, 'counts': {'books': len(active), 'files': sum(len(b['versions']) for b in active), 'archives': 0}, 'archives': [], 'wish_pending': 0}

    @app.get('/api/admin/books')
    def admin_books(request: Request):
        user = require_admin(store, request)
        return _present_catalog(store, user, include_removed=True)

    @app.patch('/api/admin/books/{bid}/policy')
    def change_policy(bid: str, body: dict, request: Request):
        user = require_admin(store, request)
        authorized_book(store, user, bid)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            current = db.execute('SELECT * FROM web_book_policies WHERE book_id=?', (bid,)).fetchone()
            policy = validated_policy(current or _DEFAULT_POLICY, body)
            write_policy(db, bid, policy)
            audit(db, user['id'], 'book.policy_changed', bid, {key: policy[key] for key in POLICY_FIELDS})
        return present_book(store, user, bid)

    @app.get('/api/books/{bid}')
    def book(bid: str, request: Request):
        return present_book(store, require_user(store, request), bid)

    def resolve_version(vid, request):
        user = require_user(store, request)
        version = store.one('SELECT * FROM versions WHERE id=?', (vid,))
        if not version or not version['book_id']:
            raise HTTPException(404, '图书版本不存在')
        authorized_book(store, user, version['book_id'])
        if store.one('SELECT 1 FROM removed_books WHERE book_id=?', (version['book_id'],)):
            raise HTTPException(404, '图书已移出，请先恢复')
        return user, version, book_access(store, user, version['book_id'])

    @app.get('/api/versions/{vid}/content')
    def content(vid: str, request: Request, structure: bool = False, summary: bool = False):
        user, version, access = resolve_version(vid, request)
        full = access['can_read_full']
        # Original-page readers need the permission-checked page count and TOC,
        # not a copy of every extracted paragraph and its layout hints.
        summary = summary and (version['format'] == 'pdf' or version['format'] == 'epub' and full)
        if summary:
            sections = []
        elif full:
            sections = store.rows('SELECT n,title,text FROM pages WHERE version_id=? ORDER BY n', (vid,))
        elif version['format'] == 'pdf':
            sections = store.rows('SELECT n,title,text FROM pages WHERE version_id=? AND n<? ORDER BY n', (vid, access['preview_pages']))
        else:
            sections, remaining = [], access['preview_chars']
            with store.db() as db:
                for row in db.execute('SELECT n,title,text FROM pages WHERE version_id=? ORDER BY n', (vid,)):
                    if remaining <= 0:
                        break
                    section = dict(row)
                    value = section['text'][:remaining]
                    # Do not expose a chapter title beyond the authorized text boundary.
                    sections.append({**section, 'title': (value.splitlines()[0] if value else '试读')[:64], 'text': value})
                    remaining -= len(value)
        try:
            check_indexed_source(store, version, roots)
        except VersionFileError:
            version = {**version, 'available': False, 'error': '原文件暂不可访问'}
        result = {'version': safe_version(version, user, access), 'sections': sections,
                  'layout_pending': False, 'access': {**access, 'truncated': not full,
                    'message': '' if full else '当前为试读内容。可联系管理员授权本书，或开通 VIP 阅读全文。'}}
        if summary:
            result['summary_only'] = True
            result['section_count'] = (result['version']['pages'] if version['format'] == 'pdf' else
                                       store.one('SELECT count(*) AS total FROM pages WHERE version_id=?', (vid,))['total'])
            if structure and full:
                from .structure import layout_source_key
                cached = store.one("""SELECT json_extract(value,'$.outline') AS outline FROM layouts
                    WHERE version_id=? AND source_hash IN (?,?) AND json_valid(value)""",
                                   (vid, layout_source_key(version), version['hash']))
                result['outline'] = json.loads(cached['outline']) if cached and cached['outline'] else []
            return result
        # Layout caches may contain full source strings: only full readers receive
        # them. Trial reflow derives structure from the authorized text itself.
        if structure and full:
            from .structure import layout_source_key
            cached = store.one('SELECT value FROM layouts WHERE version_id=? AND source_hash IN (?,?)', (vid, layout_source_key(version), version['hash']))
            layout = cached['value'] if cached else {}
            for section in sections:
                section['structure'] = layout.get('sections', {}).get(str(section['n']), [])
            result['outline'] = layout.get('outline', [])
        elif structure:
            result['outline'] = [{'label': s['title'], 'section': s['n'], 'level': 1} for s in sections]
        return result

    def available_figures(vid, request, section=None):
        from .pdf_figures import MAX_PAGES, figure_index
        user, version, access = resolve_version(vid, request)
        if version['format'] != 'pdf':
            raise HTTPException(404, '图表不存在')
        pages = version['pages'] if access['can_read_full'] else min(version['pages'], access['preview_pages'])
        limit = min(pages, MAX_PAGES)
        if section is not None and not 0 <= section < limit:
            raise HTTPException(404, '图表不存在')
        try:
            source = version_file(store, version, roots)
            return source, figure_index(store, version, source, limit), limit < pages
        except VersionFileError as exc:
            raise HTTPException(exc.status, exc.detail if user['role'] == 'admin' else '原文件暂不可访问') from exc
        except Exception as exc:
            raise HTTPException(422, '无法读取 PDF 图表') from exc

    @app.get('/api/versions/{vid}/figures')
    def pdf_figures(vid: str, request: Request):
        _, figures, limited = available_figures(vid, request)
        return {'figures': [figure.metadata() for figure in figures], 'limited': limited}

    @app.get('/api/versions/{vid}/figures/{section}/{number}')
    def pdf_figure(vid: str, section: int, number: int, request: Request):
        from .pdf_figures import render_figure
        if not 0 <= number < 6:
            raise HTTPException(404, '图表不存在')
        source, figures, _ = available_figures(vid, request, section)
        selected = next((figure for figure in figures if figure.section == section and figure.number == number), None)
        if selected is None:
            raise HTTPException(404, '图表不存在')
        try:
            return Response(render_figure(source, selected), media_type='image/png', headers={'Cache-Control': 'no-store'})
        except Exception as exc:
            raise HTTPException(422, '无法渲染 PDF 图表') from exc

    @app.get('/api/versions/{vid}/file')
    def file(vid: str, request: Request, original: bool = False,
             offset: int | None = Query(None, ge=0), size: int | None = Query(None, ge=1, le=_PDF_CHUNK_LIMIT)):
        user, version, access = resolve_version(vid, request)
        try:
            source = version_file(store, version, roots, prefer_derived=not original)
        except VersionFileError as exc:
            raise HTTPException(exc.status, exc.detail if user['role'] == 'admin' else '原文件暂不可访问') from exc
        if access['can_read_full']:
            return _serve_reader_file(source, version['format'], offset, size)
        if version['format'] != 'pdf':
            raise HTTPException(403, '试读仅提供限定正文，获得本书授权或开通 VIP 后可读取原书')
        # Generate from the source PDF, not an already shared full-file URL. No
        # metadata, attachments, annotations, outlines, forms or active actions.
        try:
            signature = source.stat()
            fingerprint = hashlib.sha256(f"raster-v1:{version['hash']}:{signature.st_size}:{signature.st_mtime_ns}".encode()).hexdigest()
            preview_dir = store.root / 'derived' / 'web-previews'
            preview_dir.mkdir(parents=True, exist_ok=True)
            target = preview_dir / f"{vid}-{fingerprint}-{access['preview_pages']}.pdf"
            with _preview_lock:
                if not target.is_file():
                    import pypdfium2 as pdfium
                    writer = PdfWriter()
                    # Rasterize only authorized pages. Copying PDF page resources
                    # can retain shared objects or hidden embedded source text.
                    document = pdfium.PdfDocument(str(source))
                    try:
                        for index in range(min(len(document), access['preview_pages'])):
                            page = document[index]
                            bitmap = None
                            try:
                                width, height = page.get_size()
                                scale = min(1.5, 1600 / max(width, height, 1))
                                bitmap = page.render(scale=scale, draw_annots=False)
                                image = bitmap.to_pil().convert('RGB')
                                try:
                                    encoded = io.BytesIO()
                                    image.save(encoded, format='PDF', resolution=72 * scale)
                                    encoded.seek(0)
                                    writer.add_page(PdfReader(encoded).pages[0])
                                finally:
                                    image.close()
                            finally:
                                if bitmap is not None:
                                    bitmap.close()
                                page.close()
                    finally:
                        document.close()
                    partial = target.with_suffix('.part')
                    with partial.open('wb') as stream:
                        writer.write(stream)
                    partial.replace(target)
        except Exception as exc:
            # Parsing errors must never fall back to the full original file.
            raise HTTPException(422, '试读文件生成失败，请联系管理员') from exc
        return _serve_reader_file(target, 'pdf', offset, size)
