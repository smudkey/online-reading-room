"""Atomic, metadata-preserving batch publication for administrators."""
from collections import defaultdict
import hashlib
import json

from fastapi import HTTPException, Request

from .catalog_metadata import CATALOG_EDITOR_FIELDS, validated_metadata
from .covers import BOOK_SOURCE_LIMIT, cover_metadata, import_cover, save_import_cover
from .library import VersionFileError, check_indexed_source, version_file
from .source_metadata import source_description
from .storage import now
from .web_accounts import audit, require_admin
from .web_book_promotions import effective_mode, utc_iso, utc_now
from .web_catalog import _DEFAULT_POLICY, present_book, validated_policy, write_policy
from .web_defaults import DEFAULT_PREVIEW_PAGES
from .wishlist import reconcile_wishlist


MAX_BOOKS = 100


def _validate(body):
    ids = body.get('book_ids')
    if (set(body) != {'book_ids', 'published'} or type(body.get('published')) is not bool
            or not isinstance(ids, list) or not 1 <= len(ids) <= MAX_BOOKS
            or not all(isinstance(value, str) and 1 <= len(value) <= 64 for value in ids)
            or len(set(ids)) != len(ids)):
        raise HTTPException(422, '请选择 1–100 本不重复的图书，并指定发布状态')
    return ids, body['published']


def _has_source(store, roots, versions):
    for version in versions:
        try:
            check_indexed_source(store, dict(version), roots)
            return True
        except (VersionFileError, OSError, ValueError, RuntimeError):
            continue
    return False


def _draft_publication_snapshot(db, store, roots):
    rows = db.execute('''SELECT b.id,b.title,b.updated,COALESCE(p.access_mode,'vip') AS access_mode,
        p.preview_pages,p.preview_chars,p.free_until FROM books b LEFT JOIN web_book_policies p ON p.book_id=b.id
        WHERE COALESCE(p.published,0)=0
        AND NOT EXISTS (SELECT 1 FROM removed_books r WHERE r.book_id=b.id)
        ORDER BY b.id''').fetchall()
    versions = defaultdict(list)
    if rows:
        for row in db.execute('''SELECT v.* FROM versions v
            WHERE v.available=1 AND COALESCE(v.error,'')=''
            AND EXISTS (SELECT 1 FROM pages pp WHERE pp.version_id=v.id)
            AND NOT EXISTS (SELECT 1 FROM web_book_policies p WHERE p.book_id=v.book_id AND p.published=1)
            AND NOT EXISTS (SELECT 1 FROM removed_books r WHERE r.book_id=v.book_id)'''):
            versions[row['book_id']].append(row)
    blocked = [row['title'] or '未填写书名' for row in rows
               if not row['title'].strip() or not _has_source(store, roots, versions[row['id']])]
    stamp = utc_iso(utc_now())
    modes = [effective_mode(dict(row), stamp) for row in rows]
    digest = hashlib.sha256(json.dumps([(tuple(row), mode) for row, mode in zip(rows, modes)],
                                      ensure_ascii=False).encode()).hexdigest()
    free = modes.count('free')
    limited = sum(row['free_until'] is not None and mode == 'free' for row, mode in zip(rows, modes))
    return rows, {'total': len(rows), 'free': free, 'vip': len(rows) - free, 'limited': limited,
                  'blocked_count': len(blocked), 'blocked': blocked[:20], 'snapshot': digest}


def fill_from_original(store, roots, book, actor_id):
    bid = book['id']
    if book.get('removed'):
        raise HTTPException(409, '请先恢复已移出的图书')
    need_description = not (book.get('description') or '').strip()
    need_cover = book['cover']['state'] != 'ready'
    description, image, edition = '', None, None
    for version in book['versions'][:8]:
        if (not need_description or description) and (not need_cover or image):
            break
        if not version['available'] or version['error'] or version['format'] not in ('pdf', 'epub'):
            continue
        try:
            path = version_file(store, version, roots, prefer_derived=False, max_size=BOOK_SOURCE_LIMIT)
        except VersionFileError:
            continue
        if need_description and not description:
            try:
                description = source_description(path, version['format'])
            except Exception:
                pass  # An unreadable metadata block must not prevent a cover from being used.
        if need_cover and not image:
            image = import_cover(path, version['format'])
            if image:
                edition = version
    filled = []
    with store.db() as db:
        db.execute('BEGIN IMMEDIATE')
        if db.execute('SELECT 1 FROM removed_books WHERE book_id=?', (bid,)).fetchone():
            raise HTTPException(409, '图书已移出，停止原书提取')
        if description and db.execute("UPDATE books SET description=?,updated=? WHERE id=? AND trim(description)=''",
                                      (description, now(), bid)).rowcount:
            filled.append('description')
        if image and db.execute('SELECT 1 FROM versions WHERE id=? AND book_id=? AND hash=? AND path=?',
                                (edition['id'], bid, edition['hash'], edition['path'])).fetchone():
            cover = cover_metadata(db, ' WHERE books.id=?', (bid,)).get(bid, {})
            if cover.get('state') != 'ready':
                save_import_cover(db, edition['id'], edition['format'], image)
                filled.append('cover')
        if filled:
            audit(db, actor_id, 'book.source_enriched', bid, {'fields': filled})
    return filled


def install_publication_routes(app, store, roots):
    @app.get('/api/admin/books/publication-all')
    def preview_all_drafts(request: Request):
        require_admin(store, request)
        with store.db() as db:
            db.execute('BEGIN')
            _, preview = _draft_publication_snapshot(db, store, roots)
            return preview

    @app.post('/api/admin/books/publication-all')
    def publish_all_drafts(body: dict, request: Request):
        user = require_admin(store, request)
        snapshot = body.get('snapshot')
        if set(body) != {'snapshot'} or not isinstance(snapshot, str) or len(snapshot) != 64:
            raise HTTPException(422, '请先核对当前草稿清单')
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            rows, current = _draft_publication_snapshot(db, store, roots)
            if snapshot != current['snapshot']:
                raise HTTPException(409, '草稿或权限设置有变化，请重新核对后发布')
            if current['blocked_count']:
                raise HTTPException(409, '有草稿缺少书名或可读原文件，未发布任何图书')
            if rows:
                db.executemany('''INSERT INTO web_book_policies(book_id,published,preview_pages) VALUES(?,1,?)
                                  ON CONFLICT(book_id) DO UPDATE SET published=1''',
                               [(row['id'], DEFAULT_PREVIEW_PAGES) for row in rows])
                audit(db, user['id'], 'book.all_drafts_published', 'catalogue',
                      {'count': len(rows), 'free': current['free'], 'vip': current['vip'], 'snapshot': snapshot})
        return {'published': len(rows)}

    @app.post('/api/admin/books/delete-drafts')
    def delete_drafts(body: dict, request: Request):
        user = require_admin(store, request)
        ids = body.get('book_ids')
        if (set(body) != {'book_ids'} or not isinstance(ids, list) or not 1 <= len(ids) <= MAX_BOOKS
                or not all(isinstance(value, str) and 1 <= len(value) <= 64 for value in ids)
                or len(set(ids)) != len(ids)):
            raise HTTPException(422, '请选择 1–100 本不重复的草稿图书')
        slots = ','.join('?' for _ in ids)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            books = {row['id']: row for row in db.execute(f'''SELECT b.id,
                COALESCE(p.published,0) AS published, r.book_id IS NOT NULL AS removed
                FROM books b LEFT JOIN web_book_policies p ON p.book_id=b.id
                LEFT JOIN removed_books r ON r.book_id=b.id WHERE b.id IN ({slots})''', ids)}
            if len(books) != len(ids) or any(row['published'] for row in books.values()):
                raise HTTPException(409, '只能删除未发布的草稿；本批未更改任何图书')
            changed = [bid for bid in ids if not books[bid]['removed']]
            if changed:
                stamp = now()
                db.executemany('INSERT INTO removed_books(book_id,removed_at) VALUES(?,?)',
                               [(bid, stamp) for bid in changed])
                affected = ','.join('?' for _ in changed)
                db.execute(f"""UPDATE jobs SET cancel=1,
                    status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END, updated=?
                    WHERE type IN ('layout','ocr') AND status IN ('queued','running')
                    AND version_id IN (SELECT id FROM versions WHERE book_id IN ({affected}))""",
                           (stamp, *changed))
                reconcile_wishlist(db)
                audit(db, user['id'], 'book.drafts_deleted', 'catalogue', {'book_ids': changed})
        return {'changed': changed, 'unchanged': [bid for bid in ids if books[bid]['removed']]}

    @app.post('/api/admin/books/{bid}/extract-source')
    def extract_source(bid: str, request: Request):
        user = require_admin(store, request)
        book = present_book(store, user, bid)
        filled = fill_from_original(store, roots, book, user['id'])
        return {'book': present_book(store, user, bid), 'filled': filled}

    @app.patch('/api/admin/books/{bid}/editor')
    def edit_book(bid: str, body: dict, request: Request):
        user = require_admin(store, request)
        metadata, access = body.get('metadata'), body.get('policy')
        if set(body) != {'metadata', 'policy'} or not isinstance(metadata, dict) or not isinstance(access, dict) or set(metadata) - CATALOG_EDITOR_FIELDS:
            raise HTTPException(422, '图书编辑字段无效')
        fields = validated_metadata(metadata)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            book = db.execute('''SELECT title, EXISTS(SELECT 1 FROM removed_books WHERE book_id=books.id) AS removed
                                 FROM books WHERE id=?''', (bid,)).fetchone()
            if not book:
                raise HTTPException(404, '图书不存在')
            current = db.execute('SELECT * FROM web_book_policies WHERE book_id=?', (bid,)).fetchone() or _DEFAULT_POLICY
            policy = validated_policy(current, access)
            if access.get('published') and book['removed']:
                raise HTTPException(409, '图书已移出，恢复后才能发布')
            if policy['published'] and not current['published']:
                editions = db.execute('''SELECT v.* FROM versions v WHERE v.book_id=? AND v.available=1
                    AND COALESCE(v.error,'')='' AND EXISTS(SELECT 1 FROM pages p WHERE p.version_id=v.id)''', (bid,))
                if not fields.get('title', book['title']).strip() or not _has_source(store, roots, editions):
                    raise HTTPException(409, '缺少书名或可读原文件，未保存。本书仍可只保存书目。')
            if fields:
                db.execute('UPDATE books SET '+','.join(key+'=?' for key in fields)+',updated=? WHERE id=?',
                           (*fields.values(), now(), bid))
            if access:
                write_policy(db, bid, policy)
            if fields.keys() & {'title', 'author', 'isbn'}:
                reconcile_wishlist(db)
            audit(db, user['id'], 'book.editor_saved', bid, {'fields': sorted(fields), 'published': bool(policy['published']),
                  **({'free_until': policy['free_until']} if 'free_until' in access else {})})
        return present_book(store, user, bid)

    @app.post('/api/admin/books/publication-batch')
    def batch_publication(body: dict, request: Request):
        user = require_admin(store, request)
        ids, published = _validate(body)
        slots = ','.join('?' for _ in ids)
        changed, unchanged = [], []
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            books = {row['id']: row for row in db.execute(f'''SELECT b.id,b.title,
                COALESCE(p.published,0) AS published, r.book_id IS NOT NULL AS removed
                FROM books b LEFT JOIN web_book_policies p ON p.book_id=b.id
                LEFT JOIN removed_books r ON r.book_id=b.id WHERE b.id IN ({slots})''', ids)}
            if len(books) != len(ids) or any(row['removed'] for row in books.values()):
                raise HTTPException(409, '本批有不存在或已移出的图书。请刷新后重新选择，未更改任何图书')
            versions = defaultdict(list)
            if published:
                for row in db.execute(f'''SELECT v.* FROM versions v WHERE v.book_id IN ({slots})
                        AND v.available=1 AND COALESCE(v.error,'')=''
                        AND EXISTS(SELECT 1 FROM pages p WHERE p.version_id=v.id)''', ids):
                    versions[row['book_id']].append(row)
            for bid in ids:
                book = books[bid]
                if bool(book['published']) == published:
                    unchanged.append(bid)
                    continue
                if published and (not book['title'].strip() or not _has_source(store, roots, versions[bid])):
                    raise HTTPException(409, f'《{book["title"][:100]}》缺少书名或可读原文件。请先核对，未更改任何图书')
                changed.append(bid)
            if changed:
                db.executemany('''INSERT INTO web_book_policies(book_id,published,preview_pages) VALUES(?,?,?)
                                  ON CONFLICT(book_id) DO UPDATE SET published=excluded.published''',
                               [(bid, int(published), DEFAULT_PREVIEW_PAGES) for bid in changed])
                audit(db, user['id'], 'book.bulk_publication', 'catalogue',
                      {'book_ids': changed, 'published': published})
        return {'changed': changed, 'unchanged': unchanged, 'published': published}
