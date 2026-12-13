"""Staff reading lists. Public lookups use current catalogue visibility."""
from collections import defaultdict
import re
import unicodedata

from fastapi import HTTPException, Query, Request, Response

from .storage import uid
from .web_accounts import audit, require_admin, timestamp
from .web_public import PUBLIC_BOOK_VISIBLE


_BOOK_ID = re.compile(r'[a-zA-Z0-9_-]{1,64}')
_NOT_FOUND = '书单不存在或暂未开放'
_PUBLIC_COUNTS = f'''
    SELECT c.id,c.title,c.description,c.published_at,COUNT(*) AS book_count
      FROM web_reading_lists c
      JOIN web_reading_list_items i ON i.list_id=c.id
      JOIN books ON books.id=i.book_id
     WHERE c.published_at IS NOT NULL AND ({PUBLIC_BOOK_VISIBLE})
     GROUP BY c.id
'''


def _text(value, label, maximum, required=False):
    if not isinstance(value, str) or len(value) > maximum or any(
        char not in '\n\r\t' and unicodedata.category(char) in ('Cc', 'Cs') for char in value
    ):
        raise HTTPException(422, f'{label}不能超过 {maximum} 个字，且不能包含控制字符')
    cleaned = value.replace('\r\n', '\n').replace('\r', '\n').strip()
    if required and not cleaned:
        raise HTTPException(422, f'请填写{label}')
    return cleaned


def _input(body, *, editing=False):
    required = {'title', 'items', 'published'}
    keys = required | {'description'} | ({'revision'} if editing else set())
    if not required <= body.keys() or body.keys() - keys:
        raise HTTPException(422, '书单资料格式无效')
    revision = body.get('revision')
    if editing and (type(revision) is not int or revision < 1):
        raise HTTPException(422, '书单版本无效，请刷新后重试')
    title = _text(body['title'], '书单名称', 80, required=True)
    if any(ch in title for ch in '\n\t'):
        raise HTTPException(422, '书单名称请填写在同一行')
    description = _text(body.get('description', ''), '导读', 1000)
    published, items = body['published'], body['items']
    if type(published) is not bool or not isinstance(items, list) or len(items) > 40:
        raise HTTPException(422, '书单最多可包含 40 本图书')
    if published and not items:
        raise HTTPException(422, '请先加入至少一本图书')
    entries, seen = [], set()
    for entry in items:
        if not isinstance(entry, dict) or set(entry) - {'book_id', 'note'}:
            raise HTTPException(422, '书单图书格式无效')
        bid = entry.get('book_id')
        if not isinstance(bid, str) or not _BOOK_ID.fullmatch(bid) or bid in seen:
            raise HTTPException(422, '请选择不重复的图书')
        entries.append((bid, _text(entry.get('note', ''), '阅读提示', 320)))
        seen.add(bid)
    return title, description, entries, published, revision


def _check_books(db, entries, published):
    if not entries:
        return
    ids = [bid for bid, _ in entries]
    slots = ','.join('?' for _ in ids)
    query = f'SELECT COUNT(*) FROM books WHERE id IN ({slots})'
    if published:
        query += ' AND (' + PUBLIC_BOOK_VISIBLE + ')'
    if db.execute(query, ids).fetchone()[0] != len(ids):
        raise HTTPException(409, '发布前请移除书单中尚未发布或已下架的图书' if published else '有图书已不存在，请刷新后重新选择')


def _row(db, lid, revision=None):
    row = db.execute('SELECT * FROM web_reading_lists WHERE id=?', (lid,)).fetchone()
    if not row:
        raise HTTPException(404, _NOT_FOUND)
    if revision is not None and row['revision'] != revision:
        raise HTTPException(409, '书单已在其他窗口更新，请重新打开后再保存')
    return row


def _entries(db, lid, visible=False):
    query = 'SELECT i.book_id,i.note FROM web_reading_list_items i'
    if visible:
        query += ' JOIN books ON books.id=i.book_id'
    query += ' WHERE i.list_id=?'
    if visible:
        query += ' AND (' + PUBLIC_BOOK_VISIBLE + ')'
    return [dict(row) for row in db.execute(query + ' ORDER BY i.position', (lid,))]


def _summary(row):
    return {
        'id': row['id'], 'title': row['title'], 'description': row['description'],
        'published': row['published_at'] is not None, 'revision': row['revision'],
    }


def _replace_items(db, lid, entries):
    db.execute('DELETE FROM web_reading_list_items WHERE list_id=?', (lid,))
    db.executemany('INSERT INTO web_reading_list_items(list_id,book_id,position,note) VALUES(?,?,?,?)',
                   ((lid, bid, position, note) for position, (bid, note) in enumerate(entries)))


def install_collection_routes(app, store):
    with store.db() as db:
        db.executescript('''
            CREATE TABLE IF NOT EXISTS web_reading_lists(
                id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL,
                updated_at TEXT NOT NULL, published_at TEXT, revision INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS web_reading_list_items(
                list_id TEXT NOT NULL REFERENCES web_reading_lists(id) ON DELETE CASCADE,
                book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
                position INTEGER NOT NULL, note TEXT NOT NULL,
                PRIMARY KEY(list_id,book_id), UNIQUE(list_id,position)
            );
            CREATE INDEX IF NOT EXISTS web_reading_list_book ON web_reading_list_items(book_id);
        ''')

    @app.api_route('/api/public/collections', methods=['GET', 'HEAD'])
    def public_index(limit: int = Query(12, ge=1, le=24), offset: int = Query(0, ge=0)):
        with store.db() as db:
            db.execute('BEGIN')
            total = db.execute(f'SELECT COUNT(*) FROM ({_PUBLIC_COUNTS})').fetchone()[0]
            rows = db.execute(_PUBLIC_COUNTS + ' ORDER BY c.published_at DESC,c.id LIMIT ? OFFSET ?',
                              (limit, min(offset, total))).fetchall()
            covers = defaultdict(list)
            if rows:
                ids = [row['id'] for row in rows]
                slots = ','.join('?' for _ in ids)
                for entry in db.execute(f'''SELECT list_id,book_id FROM (
                    SELECT i.list_id,i.book_id,ROW_NUMBER() OVER(PARTITION BY i.list_id ORDER BY i.position) AS rank
                      FROM web_reading_list_items i JOIN books ON books.id=i.book_id
                     WHERE i.list_id IN ({slots}) AND ({PUBLIC_BOOK_VISIBLE})
                    ) WHERE rank<=3 ORDER BY list_id,rank''', ids):
                    covers[entry['list_id']].append(entry['book_id'])
        return {'total': total, 'items': [{
            'id': row['id'], 'title': row['title'], 'description': row['description'],
            'book_count': row['book_count'], 'preview_book_ids': covers[row['id']],
        } for row in rows]}

    @app.api_route('/api/public/collections/{lid}', methods=['GET', 'HEAD'])
    def public_detail(lid: str):
        with store.db() as db:
            db.execute('BEGIN')
            row = _row(db, lid)
            if row['published_at'] is None:
                raise HTTPException(404, _NOT_FOUND)
            items = _entries(db, lid, visible=True)
            if not items:
                raise HTTPException(404, _NOT_FOUND)
        return {'id': lid, 'title': row['title'], 'description': row['description'], 'items': items}

    @app.get('/api/admin/collections')
    def admin_index(request: Request):
        require_admin(store, request)
        rows = store.rows('''SELECT c.*, (SELECT COUNT(*) FROM web_reading_list_items i WHERE i.list_id=c.id) AS book_count
                             FROM web_reading_lists c ORDER BY c.updated_at DESC,c.id''')
        return {'items': [{**_summary(row), 'book_count': row['book_count']} for row in rows]}

    @app.get('/api/admin/collections/{lid}')
    def admin_detail(lid: str, request: Request):
        require_admin(store, request)
        with store.db() as db:
            db.execute('BEGIN')
            return {**_summary(_row(db, lid)), 'items': _entries(db, lid)}

    @app.post('/api/admin/collections', status_code=201)
    def create(body: dict, request: Request):
        user = require_admin(store, request)
        title, description, entries, published, _ = _input(body)
        lid, stamp = uid(), timestamp()
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            _check_books(db, entries, published)
            db.execute('INSERT INTO web_reading_lists VALUES(?,?,?,?,?,1)',
                       (lid, title, description, stamp, stamp if published else None))
            _replace_items(db, lid, entries)
            audit(db, user['id'], 'collection.created', lid, {'published': published, 'books': len(entries)})
            return {**_summary(_row(db, lid)), 'items': _entries(db, lid)}

    @app.put('/api/admin/collections/{lid}')
    def update(lid: str, body: dict, request: Request):
        user = require_admin(store, request)
        title, description, entries, published, revision = _input(body, editing=True)
        stamp = timestamp()
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            row = _row(db, lid, revision)
            _check_books(db, entries, published)
            published_at = (row['published_at'] or stamp) if published else None
            db.execute('''UPDATE web_reading_lists SET title=?,description=?,updated_at=?,published_at=?,
                          revision=revision+1 WHERE id=?''', (title, description, stamp, published_at, lid))
            _replace_items(db, lid, entries)
            audit(db, user['id'], 'collection.updated', lid, {'published': published, 'books': len(entries)})
            return {**_summary(_row(db, lid)), 'items': _entries(db, lid)}

    @app.delete('/api/admin/collections/{lid}', status_code=204)
    def delete(lid: str, request: Request, revision: int = Query(ge=1)):
        user = require_admin(store, request)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            row = _row(db, lid, revision)
            if row['published_at'] is not None:
                raise HTTPException(409, '请先撤回已公开的书单')
            db.execute('DELETE FROM web_reading_lists WHERE id=?', (lid,))
            audit(db, user['id'], 'collection.deleted', lid, {})
        return Response(status_code=204)
