"""Administrator-issued full reading rights for exactly one user and book."""
from fastapi import HTTPException, Query, Request

from .storage import now
from .web_accounts import audit, require_admin


def has_book_grant(store, user_id, bid):
    return bool(store.one('SELECT 1 FROM web_book_grants WHERE user_id=? AND book_id=? AND revoked_at IS NULL',
                          (user_id, bid)))


def active_book_ids(db, user_id):
    return {row['book_id'] for row in db.execute(
        'SELECT book_id FROM web_book_grants WHERE user_id=? AND revoked_at IS NULL', (user_id,))}


def require_book(db, bid):
    if not db.execute('''SELECT 1 FROM books WHERE id=?
                         AND NOT EXISTS (SELECT 1 FROM removed_books WHERE book_id=?)''', (bid, bid)).fetchone():
        raise HTTPException(404, '图书不存在或已移出')


def install_book_grants(app, store):
    @app.get('/api/admin/books/{bid}/grants')
    def list_grants(bid: str, request: Request):
        require_admin(store, request)
        with store.db() as db:
            require_book(db, bid)
            return [dict(row) for row in db.execute('''SELECT u.id AS user_id,u.username,u.email,u.status,g.granted_at
                FROM web_book_grants g JOIN web_users u ON u.id=g.user_id
                WHERE g.book_id=? AND g.revoked_at IS NULL ORDER BY g.granted_at DESC,u.id''', (bid,))]

    @app.get('/api/admin/books/{bid}/grant-candidates')
    def candidates(bid: str, request: Request, q: str = Query('', max_length=254)):
        require_admin(store, request)
        term = q.strip()
        with store.db() as db:
            require_book(db, bid)
            if len(term) < 2:
                return []
            return [dict(row) for row in db.execute('''SELECT u.id AS user_id,u.username,u.email
                FROM web_users u WHERE u.role='reader' AND u.status='active'
                AND (instr(lower(u.username),lower(?))>0 OR u.email=? COLLATE NOCASE)
                AND NOT EXISTS (SELECT 1 FROM web_book_grants g WHERE g.user_id=u.id AND g.book_id=?
                                AND g.revoked_at IS NULL)
                ORDER BY CASE WHEN u.username=? COLLATE NOCASE OR u.email=? COLLATE NOCASE THEN 0 ELSE 1 END,
                         u.username COLLATE NOCASE,u.id LIMIT 15''', (term, term, bid, term, term))]

    @app.put('/api/admin/books/{bid}/grants/{user_id}')
    def grant(bid: str, user_id: str, request: Request):
        admin = require_admin(store, request)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            require_book(db, bid)
            if not db.execute("SELECT 1 FROM web_users WHERE id=? AND role='reader' AND status='active'",
                              (user_id,)).fetchone():
                raise HTTPException(404, '读者不存在或账号不可用')
            changed = db.execute('''INSERT INTO web_book_grants(user_id,book_id,granted_at) VALUES(?,?,?)
                ON CONFLICT(user_id,book_id) DO UPDATE SET granted_at=excluded.granted_at,revoked_at=NULL
                WHERE web_book_grants.revoked_at IS NOT NULL''', (user_id, bid, now())).rowcount
            if changed:
                audit(db, admin['id'], 'book.reader_access_granted', bid, {'user_id': user_id})
        return {'changed': bool(changed)}

    @app.delete('/api/admin/books/{bid}/grants/{user_id}')
    def revoke(bid: str, user_id: str, request: Request):
        admin = require_admin(store, request)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            changed = db.execute('''UPDATE web_book_grants SET revoked_at=?
                WHERE user_id=? AND book_id=? AND revoked_at IS NULL''', (now(), user_id, bid)).rowcount
            if changed:
                audit(db, admin['id'], 'book.reader_access_revoked', bid, {'user_id': user_id})
        return {'changed': bool(changed)}
