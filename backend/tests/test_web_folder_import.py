import io
import threading
import time

from test_web_catalog import site
from test_web_link_import import sample_epub


ROOT = 'https://books.example.org/collection'
ENDPOINT = '/api/admin/books/import-folder'


class FixtureResponse(io.BytesIO):
    def __init__(self, value=b'', *, status=200, **headers):
        super().__init__(value)
        self.status = status
        self.headers = headers

    def getheader(self, name):
        return self.headers.get(name.lower().replace('-', '_'))


def directory_fixture(monkeypatch, paused=None):
    from app import book_download

    requests = []
    epub = sample_epub()
    files = {
        '/collection': lambda: FixtureResponse(status=301, location='/collection/'),
        '/collection/': lambda: FixtureResponse(b'''<html><body>
            <a href="../outside.pdf">outside</a><a href="?C=N;O=D">sort</a>
            <a href="https://elsewhere.example.org/collection/away.epub">other host</a>
            <a href="bad.txt">Not a file</a><a href="one.epub">One</a>
            <a href="sub/">Subdirectory</a><a href="image.png">image</a>
            <a href="/collection/one.epub?ignored=duplicate">Duplicate link</a>
            <a href="wrong-location.pdf">Redirect outside scope</a>
            <a href="http://books.example.org/collection/insecure.pdf">insecure</a>
        </body></html>''', content_type='text/html; charset=utf-8'),
        '/collection/sub/': lambda: FixtureResponse(b'<a href="../">up</a><a href="copy.epub">copy</a><a href="two.txt?key=hidden-private-value">two</a>', content_type='text/html'),
        '/collection/one.epub': lambda: FixtureResponse(epub, content_type='application/epub+zip'),
        '/collection/sub/copy.epub': lambda: FixtureResponse(epub, content_type='application/epub+zip'),
        '/collection/sub/two.txt': lambda: FixtureResponse('这是第二本书的正文。'.encode(), content_type='text/plain'),
        '/collection/bad.txt': lambda: FixtureResponse(b'<html>not a book</html>', content_type='text/html'),
        '/collection/wrong-location.pdf': lambda: FixtureResponse(status=302, location='/outside.pdf'),
    }

    def open_fixture(parts, host, port, _deadline):
        requests.append((host, parts.path))
        assert host == 'books.example.org' and port == 443
        if paused is not None and parts.path == '/collection/':
            paused.wait(5)
        assert parts.path in files, f'Unexpected attempted URL: {parts.path}'
        return io.BytesIO(), files[parts.path]()
    monkeypatch.setattr(book_download, '_open', open_fixture)
    return requests


def await_state(admin, job_id, predicate):
    for _ in range(150):
        response = admin.get(f'{ENDPOINT}/{job_id}')
        assert response.status_code == 200, response.text
        state = response.json()
        if predicate(state):
            return state
        time.sleep(0.02)
    raise AssertionError(state)


def test_folder_import_scans_nested_links_continues_on_failure_and_preserves_drafts(site, monkeypatch):
    app, admin, reader = site
    requested = directory_fixture(monkeypatch)
    assert reader.post(ENDPOINT, json={'url': ROOT, 'recursive': True}).status_code == 403
    started = admin.post(ENDPOINT, json={'url': ROOT, 'recursive': True})
    assert started.status_code == 202, started.text
    job = started.json()
    assert reader.get(f"{ENDPOINT}/{job['id']}").status_code == 403
    state = await_state(admin, job['id'], lambda data:data['status'] in {'completed','failed','cancelled'})
    assert state['status'] == 'completed', state
    assert (state['total'], state['imported'], state['duplicates'], state['failed']) == (5, 2, 1, 2)
    assert [row['status'] for row in state['items']].count('duplicate') == 1
    assert requested.count(('books.example.org', '/collection/one.epub')) == 1
    assert not any(path in ('/outside.pdf','/collection/insecure.pdf') for _, path in requested)
    assert 'hidden-private-value' not in str(state)
    assert 'hidden-private-value' not in str(app.state.store.rows('SELECT details FROM web_audit'))
    books = admin.get('/api/admin/books').json()
    assert {book['title'] for book in books} == {'河岸的书','two'}
    assert all(not book['access']['published'] and book['access']['mode'] == 'free' for book in books)
    assert next(book for book in books if book['title']=='河岸的书')['cover']['state'] == 'ready'
    assert reader.get('/api/public/catalog').json()['books'] == []
    assert admin.get(ENDPOINT).json()['id'] == job['id']


def test_stop_prevents_additional_downloads_and_keeps_job_reopenable(site, monkeypatch):
    _, admin, _ = site
    gate = threading.Event()
    requested = directory_fixture(monkeypatch, gate)
    job = admin.post(ENDPOINT, json={'url': ROOT, 'recursive': False}).json()
    try:
        assert admin.post(ENDPOINT, json={'url': ROOT, 'recursive':False}).status_code == 409
        assert admin.post(f"{ENDPOINT}/{job['id']}/stop").status_code == 200
    finally:
        gate.set()
    state = await_state(admin, job['id'], lambda data:data['status']=='cancelled')
    assert state['imported'] == 0
    assert not any(path.endswith(('.txt','.epub','.pdf')) for _,path in requested)


def test_nonrecursive_scan_never_requests_subfolders(site, monkeypatch):
    _, admin, _ = site
    requested = directory_fixture(monkeypatch)
    job = admin.post(ENDPOINT, json={'url': ROOT, 'recursive': False}).json()
    state = await_state(admin, job['id'], lambda data:data['status']=='completed')
    assert (state['total'],state['imported']) == (3,1)
    assert ('books.example.org','/collection/sub/') not in requested
