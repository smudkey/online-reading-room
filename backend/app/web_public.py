"""Read-only discovery, with no source identifiers or personal state."""
from collections import defaultdict
import io

from fastapi import HTTPException, Response
from fastapi.responses import JSONResponse
from PIL import Image

from .covers import _get_cover, cover_metadata
from .storage import unpack
from .web_book_promotions import access_payload, effective_mode, utc_iso, utc_now
from .web_order_lifecycle import payment_instructions


_BOOK_FIELDS = ('id', 'title', 'author', 'publisher', 'year', 'print_pages',
                'tags', 'isbn', 'series', 'description')
PUBLIC_BOOK_VISIBLE = """EXISTS (SELECT 1 FROM web_book_policies p
                     WHERE p.book_id=books.id AND p.published=1)
              AND NOT EXISTS (SELECT 1 FROM removed_books r WHERE r.book_id=books.id)"""
_HEADERS = {'Cache-Control': 'no-store', 'Vary': 'Cookie'}
_NOT_FOUND = '图书不存在或尚未发布'


def _published_books(store, bid=None):
    """One snapshot and batched reads; never load source paths or page content."""
    where = ' WHERE ' + PUBLIC_BOOK_VISIBLE
    args = ()
    if bid is not None:
        where += ' AND books.id=?'
        args = (bid,)
    with store.db() as db:
        db.execute('BEGIN')
        columns = ','.join('books.' + field for field in _BOOK_FIELDS)
        rows = db.execute(f"""SELECT {columns},p.access_mode,p.preview_pages,p.preview_chars,p.free_until,p.published
                              FROM books JOIN web_book_policies p ON p.book_id=books.id
                              {where} ORDER BY books.created DESC,books.id""", args).fetchall()
        if bid is not None and not rows:
            raise HTTPException(404, _NOT_FOUND, headers=_HEADERS)
        versions = defaultdict(list)
        for row in db.execute(f"""SELECT v.book_id,v.format,v.pages,v.available FROM versions v
                                  JOIN books ON books.id=v.book_id {where}
                                  ORDER BY v.book_id,v.created,v.id""", args):
            versions[row['book_id']].append({
                'id': 'public-' + str(len(versions[row['book_id']])),
                'book_id': row['book_id'], 'format': row['format'],
                'pages': row['pages'], 'text_pages': 0, 'available': bool(row['available']),
                'path': '', 'error': '', 'filename': '',
            })
        covers = cover_metadata(db, where, args)
        result = []
        stamp = utc_iso(utc_now())
        for row in rows:
            metadata = unpack(row)
            book = {field: metadata[field] for field in _BOOK_FIELDS}
            book.update({
                'versions': versions[book['id']],
                'cover': covers.get(book['id'], {'state': 'missing'}),
                'progress': None, 'favorite': False, 'status': 'to_read', 'removed': False,
                'access': access_payload(metadata, effective_mode(metadata, stamp), signed_in=False),
            })
            result.append(book)
        return result


def install_public_routes(app, store, roots):
    @app.api_route('/api/public/catalog', methods=['GET', 'HEAD'])
    def catalog():
        books = _published_books(store)
        return JSONResponse({
            'books': books,
            'counts': {'books': len(books), 'files': sum(len(book['versions']) for book in books), 'archives': 0},
            'archives': [], 'wish_pending': 0,
        }, headers=_HEADERS)

    @app.api_route('/api/public/books/{bid}', methods=['GET', 'HEAD'])
    def book(bid: str):
        return JSONResponse(_published_books(store, bid)[0], headers=_HEADERS)

    @app.api_route('/api/public/books/{bid}/cover', methods=['GET', 'HEAD'])
    def cover(bid: str):
        # This boundary is independent of middleware, including prefixed mounts.
        # Only the existing compact cover is read; no source-page API is exposed.
        if not store.one('SELECT 1 FROM books WHERE id=? AND ' + PUBLIC_BOOK_VISIBLE, (bid,)):
            raise HTTPException(404, _NOT_FOUND, headers=_HEADERS)
        _, jpeg = _get_cover(store, bid)
        if not jpeg:
            raise HTTPException(404, '封面尚未生成', headers=_HEADERS)
        try:
            with Image.open(io.BytesIO(jpeg), formats=('JPEG',)) as image:
                image.verify()
        except (OSError, ValueError, TypeError, SyntaxError, Image.DecompressionBombError):
            raise HTTPException(404, '封面尚未生成', headers=_HEADERS) from None
        return Response(jpeg, media_type='image/jpeg', headers=_HEADERS)

    @app.api_route('/api/public/membership', methods=['GET', 'HEAD'])
    def plans():
        fields = ('id', 'name', 'months', 'lifetime', 'price_cents', 'enabled')
        with store.db() as db:
            db.execute('BEGIN')
            rows = db.execute('SELECT id,name,months,lifetime,price_cents,enabled FROM web_plans ORDER BY lifetime,months,id').fetchall()
            ready = bool(payment_instructions(db))
        public = [{**{field: row[field] for field in fields}, 'lifetime': bool(row['lifetime']),
                   'enabled': bool(row['enabled'])} for row in rows]
        return JSONResponse({'plans': public, 'membership': None, 'payment_instructions': '', 'payment_ready': ready}, headers=_HEADERS)
