from fastapi.testclient import TestClient

from app.main import create_app


def test_standalone_website_uses_uploaded_books_without_nas_routes(tmp_path, monkeypatch):
    external = tmp_path / 'nas'
    external.mkdir()
    monkeypatch.setenv('LIBRARY_DIRS', str(external))
    data = tmp_path / 'web'
    app = create_app(data, start_worker=False, standalone_web=True)
    assert app.state.roots == []
    with TestClient(app, headers={'X-Requested-With': 'NASReader'}) as admin:
        token = (data / 'setup-token.txt').read_text(encoding='utf-8')
        setup = admin.post('/api/auth/setup', json={'username': 'owner', 'email': 'owner@example.test',
                           'password': 'healthy standalone website pass', 'token': token})
        assert setup.status_code == 200
        for path in ('/api/config', '/api/filesystem', '/api/directories', '/api/jobs/center', '/api/backup'):
            assert admin.get(path).status_code == 404, path
        assert not any(getattr(route, 'path', '').startswith('/api/mobile/') for route in app.routes)
        assert admin.get('/api/mobile/identity').status_code == 403
        assert admin.post('/api/jobs', json={'type': 'scan'}).status_code == 400
        uploaded = admin.post('/api/upload', files={'file': ('store-local.txt', b'Local web book.', 'text/plain')},
                              data={'workbench': 'true'})
        assert uploaded.status_code == 200, uploaded.text
        book = uploaded.json()
        assert book['access']['published'] is False
        version = book['versions'][0]
        assert admin.get(f"/api/versions/{version['id']}/file").content == b'Local web book.'
