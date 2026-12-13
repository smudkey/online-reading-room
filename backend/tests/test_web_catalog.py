import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader, PdfWriter


@pytest.fixture
def site(tmp_path):
    from app.main import create_app
    app = create_app(tmp_path / 'data', [tmp_path / 'library'], False)
    headers = {'X-Requested-With': 'NASReader'}
    with TestClient(app, headers=headers) as admin, TestClient(app, headers=headers) as reader:
        token = (tmp_path / 'data' / 'setup-token.txt').read_text().strip()
        admin.post('/api/auth/setup', json={'token': token, 'username': 'admin', 'password': 'admin-strong-password'}).raise_for_status()
        registered = reader.post('/api/auth/register', json={'username': 'alice', 'email': 'alice@example.com', 'password': 'reader-strong-password'})
        assert registered.status_code == 200, registered.text
        yield app, admin, reader


def imported(admin, name='test.txt', body=b'visible first chapter ' * 50 + b'UNAUTHORIZED_END_MARKER'):
    result = admin.post('/api/upload', files={'file': (name, body)})
    assert result.status_code == 200, result.text
    return result.json()


def publish(admin, book, **kwargs):
    result = admin.patch(f"/api/admin/books/{book['id']}/policy", json={'published': True, 'access_mode': 'vip', 'preview_pages': 2, 'preview_chars': 100, **kwargs})
    assert result.status_code == 200, result.text
    return result.json()


def test_trial_server_filters_text_file_and_administrative_exits(site):
    app, admin, reader = site
    b = imported(admin)
    vid = b['versions'][0]['id']
    assert reader.get('/api/books').json()['books'] == []
    assert reader.get(f"/api/books/{b['id']}").status_code == 404
    assert reader.get(f'/api/versions/{vid}/content').status_code == 404
    publish(admin, b)
    body = reader.get(f'/api/versions/{vid}/content?structure=true')
    assert body.status_code == 200, body.text
    payload = body.json()
    assert payload['access']['truncated'] is True
    assert sum(len(s['text']) for s in payload['sections']) <= 100
    assert 'UNAUTHORIZED_END_MARKER' not in body.text
    assert payload['version'].get('path', '') == ''
    for suffix in ('', '?original=true'):
        assert reader.get(f'/api/versions/{vid}/file' + suffix).status_code == 403
    for path in ('/api/backup', '/api/config', '/api/filesystem', '/api/directories', '/api/jobs', '/api/mobile/identity', '/api/admin/users'):
        assert reader.get(path).status_code == 403, path
    assert reader.post('/api/upload', files={'file': ('bad.txt', b'bad')}).status_code == 403
    assert reader.patch(f"/api/books/{b['id']}", json={'title': 'hacked'}).status_code == 403
    # Full content is never exposed by the legacy metadata or global backup API.
    assert 'UNAUTHORIZED_END_MARKER' not in reader.get('/api/books').text


def test_pdf_trial_is_separate_page_limited_document_and_ranges(site):
    app, admin, reader = site
    writer = PdfWriter()
    for _ in range(8):
        writer.add_blank_page(width=200, height=300)
    writer.add_attachment('forbidden.txt', b'UNAUTHORIZED_END_MARKER')
    output = io.BytesIO()
    writer.write(output)
    original = output.getvalue()
    b = imported(admin, 'sample.pdf', original)
    publish(admin, b)
    vid = b['versions'][0]['id']
    response = reader.get(f'/api/versions/{vid}/file?original=true')
    assert response.status_code == 200, response.text
    preview = PdfReader(io.BytesIO(response.content))
    assert len(preview.pages) == 2
    assert not list(preview.attachments)
    assert b'UNAUTHORIZED_END_MARKER' not in response.content
    assert response.content != original
    partial = reader.get(f'/api/versions/{vid}/file', headers={'Range': 'bytes=0-63'})
    assert partial.status_code == 206
    assert partial.headers['content-range'].endswith('/' + str(len(response.content)))
    browser_range = reader.get(f'/api/versions/{vid}/file?offset=0&size=64')
    assert browser_range.status_code == 200 and browser_range.headers['content-type'] == 'application/octet-stream'
    assert browser_range.headers['x-reader-pdf-range'] == f'bytes 0-63/{len(response.content)}'
    assert browser_range.content == partial.content and 'no-store' in browser_range.headers['cache-control']
    assert reader.get(f'/api/versions/{vid}/file?offset={len(response.content)}&size=64').status_code == 416
    assert reader.get(f'/api/versions/{vid}/file?offset=0&size=1048577').status_code == 422
    content = reader.get(f'/api/versions/{vid}/content').json()
    assert content['version']['pages'] == 2
    assert all(s['n'] < 2 for s in content['sections'])
    assert reader.get(f"/api/books/{b['id']}").json()['versions'][0]['pages'] == 2


def test_original_reader_summary_is_small_and_preserves_trial_limits(site):
    app, admin, reader = site
    writer = PdfWriter()
    for _ in range(8):
        writer.add_blank_page(width=200, height=300)
    output = io.BytesIO()
    writer.write(output)
    book = imported(admin, 'with-index.pdf', output.getvalue())
    vid = book['versions'][0]['id']
    route = f'/api/versions/{vid}/content?structure=true'
    app.state.store.run('UPDATE pages SET text=? WHERE version_id=? AND n=7', ('LAST_PAGE_MARKER ' * 4096, vid))
    digest = app.state.store.one('SELECT hash FROM versions WHERE id=?', (vid,))['hash']
    outline = [{'label': 'LAST_OUTLINE_MARKER', 'section': 7, 'level': 1}]
    app.state.store.run('INSERT OR REPLACE INTO layouts VALUES(?,?,?)', (vid, digest, json.dumps({'outline': outline})))
    assert reader.get(route+'&summary=true').status_code == 404
    publish(admin, book)
    trial = reader.get(route+'&summary=true').raise_for_status()
    assert trial.json()['summary_only'] and trial.json()['section_count'] == 2
    assert trial.json()['sections'] == [] and 'LAST_' not in trial.text
    publish(admin, book, access_mode='free')
    quick = reader.get(route+'&summary=true').raise_for_status()
    assert quick.json()['section_count'] == 8 and quick.json()['sections'] == []
    assert quick.json()['outline'] == outline and 'LAST_PAGE_MARKER' not in quick.text
    full = reader.get(route).raise_for_status()
    assert 'LAST_PAGE_MARKER' in full.text and len(quick.content) < len(full.content) / 20


def test_free_book_unrestricted_but_hidden_or_removed_books_are_not(site):
    app, admin, reader = site
    b = imported(admin)
    publish(admin, b, access_mode='free')
    vid = b['versions'][0]['id']
    assert reader.get(f'/api/versions/{vid}/file').status_code == 200
    assert 'UNAUTHORIZED_END_MARKER' in reader.get(f'/api/versions/{vid}/content').text
    app.state.store.run('INSERT INTO removed_books VALUES(?,?)', (b['id'], '2026-12-10'))
    assert reader.get(f'/api/versions/{vid}/file').status_code == 404
    assert reader.get(f'/api/versions/{vid}/content').status_code == 404


def test_epub_trial_cannot_download_original_or_complete_text(site):
    app, admin, reader = site
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w') as archive:
        archive.writestr('mimetype', 'application/epub+zip')
        archive.writestr('META-INF/container.xml', '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>')
        archive.writestr('OEBPS/content.opf', '<package xmlns="http://www.idpf.org/2007/opf"><metadata/><manifest><item id="one" href="one.xhtml"/><item id="two" href="two.xhtml"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>')
        archive.writestr('OEBPS/one.xhtml', '<html><body><h1>Chapter one</h1><p>' + 'allowed text ' * 100 + '</p></body></html>')
        archive.writestr('OEBPS/two.xhtml', '<html><body><h1>Forbidden</h1><p>UNAUTHORIZED_END_MARKER</p></body></html>')
    b = imported(admin, 'sample.epub', out.getvalue())
    publish(admin, b)
    vid = b['versions'][0]['id']
    assert reader.get(f'/api/versions/{vid}/file').status_code == 403
    response = reader.get(f'/api/versions/{vid}/content?structure=true')
    assert response.status_code == 200
    assert 'UNAUTHORIZED_END_MARKER' not in response.text
    assert response.json()['access']['can_read_full'] is False


def test_vip_confirmation_unlocks_and_revocation_relocks(site):
    app, admin, reader = site
    b = imported(admin)
    publish(admin, b)
    vid = b['versions'][0]['id']
    user = reader.get('/api/auth/status').json()['user']
    grant = admin.post(f"/api/admin/users/{user['id']}/membership", json={'months': 1, 'lifetime': False, 'note': 'Confirmed offline payment'})
    assert grant.status_code == 200, grant.text
    assert reader.get(f'/api/versions/{vid}/file').status_code == 200
    assert 'UNAUTHORIZED_END_MARKER' in reader.get(f'/api/versions/{vid}/content').text
    revoke = admin.request('DELETE', f"/api/admin/users/{user['id']}/membership", json={'note': 'Refund confirmed'})
    assert revoke.status_code == 200, revoke.text
    assert reader.get(f'/api/versions/{vid}/file').status_code == 403


def test_prefixed_deployment_keeps_auth_and_legacy_admin_boundary(site):
    app, _, reader = site
    with TestClient(app, root_path='/reader') as prefixed:
        assert prefixed.get('/reader/api/books').status_code == 401
        prefixed.cookies.update(reader.cookies)
        for path in ('/api/backup', '/api/config', '/api/mobile/identity'):
            assert prefixed.get('/reader' + path).status_code == 403
        assert prefixed.get('/reader/api/books').status_code == 200


def test_reupload_needs_a_new_publication_decision_and_merge_is_disabled(site):
    _, admin, reader = site
    b = imported(admin)
    publish(admin, b, access_mode='free')
    assert len(reader.get('/api/books').json()['books']) == 1
    duplicate = imported(admin)
    assert duplicate['id'] == b['id']
    assert reader.get('/api/books').json()['books'] == []
    assert admin.post(f"/api/books/{b['id']}/merge", json={'other_id': b['id']}).status_code == 403
