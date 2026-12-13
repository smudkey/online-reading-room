from fastapi.testclient import TestClient

from test_web_catalog import imported, publish, site


def test_read_later_is_private_idempotent_and_independent_of_progress(site):
    app, admin, reader = site
    title = imported(admin)
    bid = title['id']
    state = f'/api/books/{bid}/state'
    assert reader.patch(state, json={'read_later': True}).status_code == 404
    publish(admin, title)
    first = reader.patch(state, json={'read_later': True})
    assert first.status_code == 200, first.text
    saved = first.json()['read_later_at']
    assert saved
    assert reader.patch(state, json={'read_later': True}).json()['read_later_at'] == saved
    assert reader.patch(state, json={'read_later': 'true'}).status_code == 400
    assert reader.patch(state, json={'read_later_at': 'invalid'}).status_code == 400
    reader.put('/api/progress/'+title['versions'][0]['id'], json={'fraction': 0.3}).raise_for_status()
    data = reader.get('/api/books').json()['books'][0]
    assert data['read_later_at'] == saved
    assert data['status'] == 'reading' and data['favorite'] is False
    assert admin.get(f'/api/books/{bid}').json()['read_later_at'] is None
    with TestClient(app) as visitor:
        assert 'read_later_at' not in visitor.get(f'/api/public/books/{bid}').json()
        assert visitor.patch(state, json={'read_later': False}, headers={'X-Requested-With':'NASReader'}).status_code == 401
    cleared = reader.patch(state, json={'read_later': False, 'favorite': True}).json()
    assert cleared['read_later_at'] is None and cleared['status'] == 'reading'
    assert reader.get(f'/api/books/{bid}').json()['favorite'] is True
