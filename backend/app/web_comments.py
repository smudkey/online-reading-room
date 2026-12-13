"""Public discussion attached to published books, with account-scoped writes."""
import re
import secrets
import unicodedata

from fastapi import HTTPException, Query, Request, Response

from .web_accounts import audit, current_user, rate_limit, require_user, timestamp


_FEED_FIELDS = '''SELECT c.id,c.user_id,c.text,c.created_at,c.edited_at,u.username
                  FROM web_book_comments c JOIN web_users u ON u.id=c.user_id'''
_CURSOR = re.compile(r'([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{6})?\+00:00)~([0-9a-f]{32})')


def _published(db, bid):
    row = db.execute('''SELECT 1 FROM books b
                         JOIN web_book_policies p ON p.book_id=b.id AND p.published=1
                         WHERE b.id=? AND NOT EXISTS
                         (SELECT 1 FROM removed_books r WHERE r.book_id=b.id)''', (bid,)).fetchone()
    if not row:
        raise HTTPException(404, '图书不存在或尚未发布')


def _content(body):
    text = body.get('text')
    if not isinstance(text, str) or len(text) > 4000:
        raise HTTPException(422, '留言需要 1 至 1000 个字')
    text = text.replace('\r\n', '\n').replace('\r', '\n').strip()
    if not 1 <= len(text) <= 1000:
        raise HTTPException(422, '留言需要 1 至 1000 个字')
    if any(ch not in '\n\t' and unicodedata.category(ch) in ('Cc', 'Cs') for ch in text):
        raise HTTPException(422, '留言含有无法显示的字符')
    return text


def _comment(db, bid, cid):
    row = db.execute(_FEED_FIELDS + ' WHERE c.book_id=? AND c.id=?', (bid, cid)).fetchone()
    if not row:
        raise HTTPException(404, '这条留言已不存在')
    return row


def _view(row, user):
    owner = bool(user and user['id'] == row['user_id'])
    return {
        'id': row['id'], 'text': row['text'], 'author': row['username'],
        'created_at': row['created_at'], 'edited_at': row['edited_at'],
        'can_edit': owner, 'can_delete': owner or bool(user and user['role'] == 'admin'),
    }


def install_comment_routes(app, store):
    with store.db() as db:
        db.executescript('''
            CREATE TABLE IF NOT EXISTS web_book_comments(
                id TEXT PRIMARY KEY, book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
                user_id TEXT NOT NULL REFERENCES web_users(id) ON DELETE CASCADE,
                text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND 1000),
                created_at TEXT NOT NULL, edited_at TEXT
            );
            CREATE INDEX IF NOT EXISTS web_book_comments_feed
                ON web_book_comments(book_id, created_at DESC, id DESC);
            CREATE INDEX IF NOT EXISTS web_book_comments_user ON web_book_comments(user_id);
        ''')

    @app.api_route('/api/public/books/{bid}/comments', methods=['GET', 'HEAD'])
    def comments(bid: str, request: Request, response: Response,
                 limit: int = Query(12, ge=1, le=30), before: str | None = Query(None, max_length=65)):
        user = current_user(store, request)
        cursor = _CURSOR.fullmatch(before) if before is not None else None
        if before is not None and not cursor:
            raise HTTPException(422, '评论分页位置无效，请刷新后重试')
        with store.db() as db:
            db.execute('BEGIN')
            _published(db, bid)
            total = db.execute('SELECT COUNT(*) FROM web_book_comments WHERE book_id=?', (bid,)).fetchone()[0]
            where = ' WHERE c.book_id=?'
            args = (bid,)
            if cursor:
                where += ' AND (c.created_at, c.id)<(?, ?)'
                args += cursor.groups()
            rows = db.execute(_FEED_FIELDS + where + ' ORDER BY c.created_at DESC,c.id DESC LIMIT ?',
                              (*args, limit + 1)).fetchall()
        response.headers['Vary'] = 'Cookie'
        page = rows[:limit]
        next_cursor = f"{page[-1]['created_at']}~{page[-1]['id']}" if len(rows) > limit else None
        return {'items': [_view(row, user) for row in page], 'total': total, 'next_cursor': next_cursor}

    @app.post('/api/books/{bid}/comments', status_code=201)
    def post_comment(bid: str, body: dict, request: Request):
        user = require_user(store, request)
        text = _content(body)
        rate_limit(store, request, 'post_comment', user['id'], limit=12, window=60)
        cid = secrets.token_hex(16)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            _published(db, bid)
            db.execute('INSERT INTO web_book_comments(id,book_id,user_id,text,created_at) VALUES(?,?,?,?,?)',
                       (cid, bid, user['id'], text, timestamp()))
            return _view(_comment(db, bid, cid), user)

    @app.patch('/api/books/{bid}/comments/{cid}')
    def edit_comment(bid: str, cid: str, body: dict, request: Request):
        user = require_user(store, request)
        text = _content(body)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            _published(db, bid)
            row = _comment(db, bid, cid)
            if row['user_id'] != user['id']:
                raise HTTPException(403, '只能编辑自己的留言')
            if text == row['text']:
                return _view(row, user)
            db.execute('UPDATE web_book_comments SET text=?,edited_at=? WHERE id=?', (text, timestamp(), cid))
            return _view(_comment(db, bid, cid), user)

    @app.delete('/api/books/{bid}/comments/{cid}', status_code=204)
    def remove_comment(bid: str, cid: str, request: Request):
        user = require_user(store, request)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            _published(db, bid)
            row = _comment(db, bid, cid)
            if row['user_id'] != user['id']:
                if user['role'] != 'admin':
                    raise HTTPException(403, '只能删除自己的留言')
                audit(db, user['id'], 'comment_removed', cid, {'book_id': bid, 'author_id': row['user_id']})
            db.execute('DELETE FROM web_book_comments WHERE id=?', (cid,))
        return Response(status_code=204)
