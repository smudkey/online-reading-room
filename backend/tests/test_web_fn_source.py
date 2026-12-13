import json

from fastapi.testclient import TestClient

from app.main import create_app


def test_fn_source_is_readable_only_by_admin_and_not_part_of_the_public_catalogue(tmp_path, monkeypatch):
    monkeypatch.setenv('REGISTRATION_EMAIL_VERIFICATION', '0')
    root = tmp_path / 'data'
    app = create_app(root, [], False)
    sample = root / 'private-sources' / 'fn-share.json'
    sample.parent.mkdir()
    sample.write_text(json.dumps({'label': '理财', 'captured_at': '2026-12-13T00:00:00+08:00',
                                  'url': 'https://share.fnnas.net/s/private-reference',
                                  'files': [{'name': '私人书目.pdf', 'bytes': 180},
                                            {'name': 'notes.zip', 'bytes': 100},
                                            {'name': '../private', 'bytes': 100}]}), encoding='utf-8')
    endpoint = '/api/admin/sources/fn-share'
    headers = {'X-Requested-With': 'NASReader'}
    with TestClient(app, headers=headers) as admin, TestClient(app, headers=headers) as reader:
        assert reader.get(endpoint).status_code == 401
        assert 'private-reference' not in reader.get('/api/public/catalog').text
        token = (root / 'setup-token.txt').read_text(encoding='utf-8')
        assert admin.post('/api/auth/setup', json={'username': 'owner', 'email': 'owner@example.test',
                          'password': 'local test administrator credential', 'token': token}).status_code == 200
        assert reader.post('/api/auth/register', json={'username': 'reader', 'email': 'reader@example.test',
                           'password': 'local test reader credential'}).status_code == 200
        assert reader.get(endpoint).status_code == 403
        source = admin.get(endpoint).json()
        assert source['url'] == 'https://share.fnnas.net/s/private-reference'
        assert [(file['name'], file['supported']) for file in source['files']] == [('私人书目.pdf', True), ('notes.zip', False)]
