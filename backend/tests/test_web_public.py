"""Anonymous discovery exposes published metadata, never reader or source data."""
import io
import json

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image


@pytest.fixture
def public_site(tmp_path):
    from app.main import create_app
    app = create_app(tmp_path / 'data', [tmp_path / 'library'], False)
    store = app.state.store
    picture = io.BytesIO()
    Image.new('RGB', (12, 18), 'blue').save(picture, 'JPEG')
    with store.db() as db:
        for bid in ('free', 'vip', 'draft', 'removed', 'no-policy'):
            db.execute("INSERT INTO books(id,title,author,publisher,year,print_pages,tags,favorite,status,created,updated,isbn,series,description) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       (bid, 'Book ' + bid, 'Author', 'Publisher', 2025, 120, '["科学"]', 1, 'reading', 'PRIVATE_CREATED', 'PRIVATE_UPDATED', '9780000000001', 'A series', 'Public synopsis'))
            db.execute("INSERT INTO versions(id,book_id,hash,path,format,pages,text_pages,available,error,derived,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                       ('PRIVATE_VERSION_' + bid, bid, 'PRIVATE_HASH_' + bid, '/PRIVATE_SOURCE/' + bid + '.txt', 'txt', 12, 12, 1, 'PRIVATE_ERROR', '/PRIVATE_DERIVED/' + bid, '2026-01-01'))
            db.execute('INSERT INTO pages VALUES(?,?,?,?)', ('PRIVATE_VERSION_' + bid, 0, 'PRIVATE_CHAPTER', 'UNAUTHORIZED_END_MARKER'))
            db.execute('INSERT INTO layouts VALUES(?,?,?)', ('PRIVATE_VERSION_' + bid, 'PRIVATE_HASH_' + bid, json.dumps({'text': 'UNAUTHORIZED_END_MARKER'})))
            db.execute('INSERT INTO manual_covers VALUES(?,?,?,?,?,?)', (bid, 'safe-revision', 'upload', None, None, picture.getvalue()))
            if bid != 'no-policy':
                db.execute('INSERT INTO web_book_policies(book_id,access_mode,published,preview_pages,preview_chars) VALUES(?,?,?,?,?)',
                           (bid, 'free' if bid == 'free' else 'vip', bid != 'draft', 2, 100))
        db.execute('INSERT INTO removed_books VALUES(?,?)', ('removed', '2026-12-10'))
        db.execute("INSERT INTO web_settings VALUES('payment_instructions','PRIVATE_PAYMENT_INSTRUCTIONS')")
        db.execute("UPDATE web_plans SET price_cents=9900,enabled=1 WHERE months=12")
    with TestClient(app, headers={'X-Requested-With': 'NASReader'}) as guest:
        yield app, guest, picture.getvalue()


def test_guest_catalogue_allows_only_published_bibliographic_metadata(public_site):
    _, guest, _ = public_site
    response = guest.get('/api/public/catalog')
    assert response.status_code == 200, response.text
    result = response.json()
    assert {book['id'] for book in result['books']} == {'free', 'vip'}
    assert result['counts'] == {'books': 2, 'files': 2, 'archives': 0}
    assert result['archives'] == []
    assert result['wish_pending'] == 0
    allowed = {'id', 'title', 'author', 'publisher', 'year', 'print_pages', 'tags', 'isbn', 'series', 'description',
               'versions', 'cover', 'progress', 'favorite', 'status', 'removed', 'access'}
    for book in result['books']:
        assert set(book) == allowed
        assert book['tags'] == ['科学']
        assert book['progress'] is None
        assert book['favorite'] is False
        assert book['status'] == 'to_read'
        assert book['removed'] is False
        assert book['access'] == {'mode': book['id'], 'published': True, 'can_read_full': False, 'preview_pages': 2, 'preview_chars': 100}
        assert book['versions'] == [{'id': 'public-0', 'book_id': book['id'], 'format': 'txt', 'pages': 12, 'text_pages': 0,
                                     'available': True, 'path': '', 'error': '', 'filename': ''}]
        detail = guest.get('/api/public/books/' + book['id'])
        assert detail.status_code == 200
        assert detail.json() == book
    for secret in ('PRIVATE_', 'UNAUTHORIZED_END_MARKER', 'pages": [', 'user_id', 'source_hash'):
        assert secret not in response.text


def test_search_pages_publish_only_escaped_bibliographic_metadata(public_site):
    from xml.etree import ElementTree as ET
    from app.web_seo import install_seo_routes

    original, _, _ = public_site
    store = original.state.store
    store.run('UPDATE books SET description=? WHERE id=?', ('A </script><script> synopsis', 'vip'))
    seo = FastAPI()
    install_seo_routes(seo, store, '<title>在线阅览室</title><div id="root"></div>', 'https://reader.example')
    with TestClient(seo) as guest:
        urls = {node.text for node in ET.fromstring(guest.get('/sitemap.xml').content).findall('.//{*}loc')}
        assert urls == {'https://reader.example' + path for path in ('/', '/catalogue', '/help', '/book/free', '/book/vip')}
        assert 'Sitemap: https://reader.example/sitemap.xml' in guest.get('/robots.txt').text
        book = guest.get('/book/vip', headers={'Host': 'other.example'})
        assert '<h1>Book vip</h1>' in book.text
        assert 'rel="canonical" href="https://reader.example/book/vip"' in book.text
        assert '</script><script>' not in book.text
        assert 'PRIVATE_' not in book.text and 'UNAUTHORIZED_END_MARKER' not in book.text
        for bid in ('draft', 'removed', 'no-policy', 'unknown'):
            hidden = guest.get('/book/' + bid)
            assert hidden.status_code == 404 and 'noindex' in hidden.headers['X-Robots-Tag']


@pytest.mark.parametrize('bid', ['draft', 'removed', 'no-policy', 'unknown'])
def test_guest_detail_and_cover_hide_unpublished_and_removed_books(public_site, bid):
    _, guest, _ = public_site
    for suffix in ('', '/cover'):
        response = guest.get('/api/public/books/' + bid + suffix)
        assert response.status_code == 404
        assert 'PRIVATE_' not in response.text


def test_guest_cover_returns_only_stored_jpeg_without_caching(public_site):
    _, guest, jpeg = public_site
    for bid in ('free', 'vip'):
        response = guest.get('/api/public/books/' + bid + '/cover')
        assert response.status_code == 200
        assert response.content == jpeg
        assert response.headers['content-type'] == 'image/jpeg'
        assert response.headers['cache-control'] == 'no-store'
        assert 'Cookie' in response.headers['vary']


def test_public_cover_never_serves_corrupt_or_non_image_cache_bytes(public_site):
    app, guest, _ = public_site
    app.state.store.run('UPDATE manual_covers SET jpeg=? WHERE book_id=?', (b'PRIVATE_SOURCE_FILE_NOT_A_JPEG', 'free'))
    response = guest.get('/api/public/books/free/cover')
    assert response.status_code == 404
    assert b'PRIVATE_SOURCE_FILE' not in response.content


def test_public_head_and_cover_query_do_not_add_content_capabilities(public_site):
    _, guest, jpeg = public_site
    for path in ('/api/public/catalog', '/api/public/books/free', '/api/public/books/free/cover', '/api/public/membership'):
        response = guest.head(path)
        assert response.status_code == 200
        assert response.content == b''
    response = guest.get('/api/public/books/free/cover?page=99&version=PRIVATE_VERSION_free&original=true')
    assert response.status_code == 200
    assert response.content == jpeg


def test_public_plans_exclude_payment_and_actual_membership(public_site):
    _, guest, _ = public_site
    response = guest.get('/api/public/membership')
    assert response.status_code == 200
    result = response.json()
    assert set(result) == {'plans', 'membership', 'payment_instructions', 'payment_ready'}
    assert isinstance(result['payment_ready'], bool)
    assert result['membership'] is None
    assert result['payment_instructions'] == ''
    assert any(plan['months'] == 12 and plan['price_cents'] == 9900 and plan['enabled'] for plan in result['plans'])
    for plan in result['plans']:
        assert set(plan) == {'id', 'name', 'months', 'lifetime', 'price_cents', 'enabled'}
    assert 'PRIVATE_' not in response.text


def test_public_routes_do_not_open_existing_content_or_administration(public_site):
    _, guest, _ = public_site
    for path in ('/api/books', '/api/books/free', '/api/books/free/cover', '/api/versions/PRIVATE_VERSION_free/content',
                 '/api/versions/PRIVATE_VERSION_free/file', '/api/backup', '/api/config', '/api/admin/books', '/api/membership', '/api/me'):
        assert guest.get(path).status_code == 401, path
    for path in ('/api/public/catalog/extra', '/api/public/catalogue', '/api/public/books/free/content',
                 '/api/public/books/free/cover/extra', '/api/public/backup', '/api/public/books//cover'):
        assert guest.get(path).status_code == 401, path
    for path in ('/api/public/catalog', '/api/public/books/free', '/api/public/books/free/cover', '/api/public/membership'):
        for method in ('POST', 'PATCH', 'DELETE'):
            assert guest.request(method, path, json={}).status_code in (401, 405)


def test_prefixed_public_deployment_keeps_exact_routes_and_restricted_content(public_site):
    app, _, _ = public_site
    with TestClient(app, root_path='/reader') as guest:
        assert guest.get('/reader/api/public/catalog').status_code == 200
        assert guest.get('/reader/api/public/books/free').status_code == 200
        assert guest.get('/reader/api/public/books/draft/cover').status_code == 404
        assert guest.get('/reader/api/public/catalog/extra').status_code == 401
        assert guest.get('/reader/api/backup').status_code == 401
        assert guest.get('/reader/api/versions/PRIVATE_VERSION_free/content').status_code == 401


def test_public_handlers_enforce_policy_without_outer_middleware(public_site):
    from app.web_public import install_public_routes
    source, _, _ = public_site
    standalone = FastAPI()
    install_public_routes(standalone, source.state.store, source.state.roots)
    with TestClient(standalone, root_path='/reader') as guest:
        assert guest.get('/reader/api/public/books/free').status_code == 200
        assert guest.get('/reader/api/public/books/draft').status_code == 404
        assert guest.get('/reader/api/public/books/removed/cover').status_code == 404
        assert guest.post('/reader/api/public/catalog').status_code == 405
