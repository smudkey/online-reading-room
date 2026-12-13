"""Private reader requests and the library's acquisition queue."""
from datetime import datetime, timedelta, timezone
import re
import unicodedata

from fastapi import HTTPException, Query, Request

from .catalog_metadata import isbn_value
from .storage import uid
from .web_accounts import audit, require_admin, require_user, timestamp
from .web_public import PUBLIC_BOOK_VISIBLE
from .wishlist import edition_key, normalize


_ACTIVE = ('pending', 'planned')
_STATES = (*_ACTIVE, 'added', 'declined', 'withdrawn')
_DECISIONS = ('planned', 'added', 'declined')
_REQUEST_FIELDS = {'title': ('书名', 160), 'author': ('作者', 120),
                   'isbn': ('ISBN', 40), 'note': ('补充说明', 600)}
_VIEW = f"""
    SELECT r.*,u.username,books.title AS book_title,
           CASE WHEN books.id IS NOT NULL AND ({PUBLIC_BOOK_VISIBLE}) THEN 1 ELSE 0 END AS visible
      FROM web_book_requests r JOIN web_users u ON u.id=r.user_id
      LEFT JOIN books ON books.id=r.book_id
"""


def _text(value, label, maximum, multiline=False):
    allowed = '\n\r\t' if multiline else ''
    if not isinstance(value, str) or len(value) > maximum or any(
        char not in allowed and unicodedata.category(char) in ('Cc', 'Cs') for char in value
    ):
        raise HTTPException(422, f'{label}格式无效或超过 {maximum} 个字')
    return value.replace('\r\n', '\n').replace('\r', '\n').strip()


def _request_values(body):
    if body.keys() - _REQUEST_FIELDS.keys():
        raise HTTPException(422, '推荐资料格式无效')
    title, author, isbn, note = (
        _text(body.get(field, ''), label, limit, field == 'note')
        for field, (label, limit) in _REQUEST_FIELDS.items()
    )
    if not normalize(title, True):
        raise HTTPException(422, '请填写要推荐的书名')
    isbn = isbn_value(isbn)
    if isbn is None:
        raise HTTPException(422, 'ISBN 校验失败，请检查号码和版次')
    return title, author, isbn, note


def _row(db, rid, user_id=None):
    query = _VIEW + ' WHERE r.id=?'
    args = (rid,)
    if user_id is not None:
        query += ' AND r.user_id=?'
        args += (user_id,)
    row = db.execute(query, args).fetchone()
    if not row:
        raise HTTPException(404, '这条推荐不存在')
    return row


def _view(row, admin=False):
    fields = ('id', 'title', 'author', 'isbn', 'note', 'reply', 'status', 'created_at', 'updated_at')
    result = {key: row[key] for key in fields}
    result['book_id'] = row['book_id'] if row['visible'] else None
    result['book_title'] = row['book_title'] if row['visible'] else None
    if admin:
        result.update(username=row['username'], revision=row['revision'])
    return result


def _index(db, *, limit, offset, user_id=None, state='all'):
    conditions, args = [], []
    if user_id is not None:
        conditions.append('r.user_id=?')
        args.append(user_id)
    if state != 'all':
        conditions.append('r.status=?')
        args.append(state)
    where = ' WHERE ' + ' AND '.join(conditions) if conditions else ''
    db.execute('BEGIN')
    total = db.execute('SELECT COUNT(*) FROM web_book_requests r' + where, args).fetchone()[0]
    sort = 'r.created_at ASC,r.id' if state in _ACTIVE else 'r.updated_at DESC,r.id'
    rows = db.execute(_VIEW + where + ' ORDER BY ' + sort + ' LIMIT ? OFFSET ?',
                      (*args, limit, min(offset, total))).fetchall()
    return {'items': [_view(row, admin=user_id is None) for row in rows], 'total': total}


def install_book_request_routes(app, store):
    with store.db() as db:
        db.executescript('''
            CREATE TABLE IF NOT EXISTS web_book_requests(
                id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES web_users(id) ON DELETE CASCADE,
                title TEXT NOT NULL, author TEXT NOT NULL, isbn TEXT NOT NULL,
                note TEXT NOT NULL, reply TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL CHECK(status IN ('pending','planned','added','declined','withdrawn')),
                book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
            );
            CREATE INDEX IF NOT EXISTS web_book_requests_owner ON web_book_requests(user_id,updated_at DESC,id);
            CREATE INDEX IF NOT EXISTS web_book_requests_created ON web_book_requests(user_id,created_at);
            CREATE INDEX IF NOT EXISTS web_book_requests_queue ON web_book_requests(status,created_at,id);
        ''')

    @app.get('/api/me/book-requests')
    def own_index(request: Request, limit: int = Query(10, ge=1, le=30), offset: int = Query(0, ge=0)):
        user = require_user(store, request)
        with store.db() as db:
            return _index(db, limit=limit, offset=offset, user_id=user['id'])

    @app.post('/api/me/book-requests', status_code=201)
    def submit(request: Request, body: dict):
        user = require_user(store, request)
        title, author, isbn, note = _request_values(body)
        key = edition_key(isbn)
        rid, stamp = uid(), timestamp()
        since = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            rows = db.execute("SELECT title,author,isbn FROM web_book_requests WHERE user_id=? AND status IN ('pending','planned')",
                              (user['id'],)).fetchall()
            for existing in rows:
                previous = edition_key(existing['isbn'])
                if key and previous:
                    same = key == previous
                else:
                    same = (normalize(title, True) == normalize(existing['title'], True)
                            and (not author or not existing['author'] or normalize(author) == normalize(existing['author'])))
                if same:
                    raise HTTPException(409, '你已经推荐过这本书，可在「我的推荐」里查看进度')
            recent = db.execute('SELECT COUNT(*) FROM web_book_requests WHERE user_id=? AND created_at>=?',
                                (user['id'], since)).fetchone()[0]
            if len(rows) >= 15:
                raise HTTPException(409, '最多可同时保留 15 条待处理推荐')
            if recent >= 10:
                raise HTTPException(429, '过去 24 小时已提交 10 条推荐，请稍后再试')
            db.execute('''INSERT INTO web_book_requests
                          (id,user_id,title,author,isbn,note,status,created_at,updated_at)
                          VALUES(?,?,?,?,?,?,'pending',?,?)''', (rid, user['id'], title, author, isbn, note, stamp, stamp))
            return _view(_row(db, rid, user['id']))

    @app.post('/api/me/book-requests/{rid}/withdraw')
    def withdraw(rid: str, request: Request):
        user = require_user(store, request)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            row = _row(db, rid, user['id'])
            if row['status'] not in _ACTIVE:
                raise HTTPException(409, '这条推荐已经处理，不能撤回')
            db.execute("UPDATE web_book_requests SET status='withdrawn',updated_at=?,revision=revision+1 WHERE id=?",
                       (timestamp(), rid))
            return _view(_row(db, rid, user['id']))

    @app.get('/api/admin/book-requests')
    def queue(request: Request, status: str = 'pending', limit: int = Query(15, ge=1, le=30),
              offset: int = Query(0, ge=0)):
        require_admin(store, request)
        if status not in (*_STATES, 'all'):
            raise HTTPException(422, '未知的推荐状态')
        with store.db() as db:
            return _index(db, limit=limit, offset=offset, state=status)

    @app.patch('/api/admin/book-requests/{rid}')
    def decide(rid: str, request: Request, body: dict):
        user = require_admin(store, request)
        revision, status, bid = body.get('revision'), body.get('status'), body.get('book_id')
        if body.keys() - {'revision', 'status', 'book_id', 'reply'} or type(revision) is not int or revision < 1 or status not in _DECISIONS:
            raise HTTPException(422, '处理资料格式无效')
        if status == 'added':
            if not isinstance(bid, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', bid):
                raise HTTPException(422, '请关联一本已发布的图书')
        elif bid is not None:
            raise HTTPException(422, '只有确认已收录时才需要关联图书')
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            row = _row(db, rid)
            if row['revision'] != revision or row['status'] not in _ACTIVE:
                raise HTTPException(409, '推荐状态已更新，请刷新队列后重试')
            if bid and not db.execute('SELECT 1 FROM books WHERE id=? AND (' + PUBLIC_BOOK_VISIBLE + ')', (bid,)).fetchone():
                raise HTTPException(409, '请先发布图书，再确认收录')
            reply = _text(body.get('reply', row['reply']), '给读者的回复', 600, multiline=True)
            if status == 'declined' and not reply:
                raise HTTPException(422, '请简要说明暂不收录的原因')
            db.execute('''UPDATE web_book_requests SET status=?,book_id=?,reply=?,
                          updated_at=?,revision=revision+1 WHERE id=?''', (status, bid, reply, timestamp(), rid))
            audit(db, user['id'], 'book_request.decided', rid, {'status': status, 'book_id': bid})
            return _view(_row(db, rid), admin=True)
