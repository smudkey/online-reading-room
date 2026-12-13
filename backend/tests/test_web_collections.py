from fastapi.testclient import TestClient

from test_web_catalog import imported, publish, site


ADMIN = '/api/admin/collections'
PUBLIC = '/api/public/collections'


def _draft(books):
    return {
        'title': '从一个问题读起',
        'description': '两本书按不同角度展开。',
        'items': [{'book_id': book['id'], 'note': f'阅读提示 {i}'} for i, book in enumerate(books, 1)],
        'published': False,
    }


def test_collections_publish_order_and_respect_live_book_visibility(site):
    app, admin, reader = site
    with TestClient(app, headers={'X-Requested-With': 'NASReader'}) as guest:
        a = imported(admin, 'first.txt', b'first')
        b = imported(admin, 'second.txt', b'SECOND_BOOK_PRIVATE_TEXT')
        publish(admin, a, access_mode='free')
        body = _draft([b, a])
        assert guest.post(ADMIN, json=body).status_code == 401
        assert reader.post(ADMIN, json=body).status_code == 403
        created = admin.post(ADMIN, json=body)
        assert created.status_code == 201, created.text
        draft = created.json()
        edit = ADMIN + '/' + draft['id']
        public = PUBLIC + '/' + draft['id']
        assert guest.get(PUBLIC).json() == {'items': [], 'total': 0}
        assert guest.get(public).status_code == 404
        body.update(published=True, revision=draft['revision'])
        assert admin.put(edit, json=body).status_code == 409
        assert admin.get(edit).json()['published'] is False
        publish(admin, b)  # VIP books may be listed without granting access to the original.
        publication = admin.put(edit, json=body)
        assert publication.status_code == 200, publication.text
        current = publication.json()
        assert reader.put(edit, json=body).status_code == 403
        listing = guest.get(PUBLIC, params={'limit': 1})
        assert listing.headers['cache-control'] == 'no-store'
        public_list = listing.json()['items'][0]
        assert public_list['preview_book_ids'] == [b['id'], a['id']]
        assert public_list['book_count'] == 2
        detail = guest.get(public).json()
        assert detail['items'] == body['items']
        assert set(detail) == {'id', 'title', 'description', 'items'}
        assert guest.get(f"/api/versions/{b['versions'][0]['id']}/file").status_code == 401
        assert reader.get(f"/api/versions/{b['versions'][0]['id']}/file").status_code == 403
        assert guest.get(PUBLIC, params={'limit': 1, 'offset': 1}).json() == {'items': [], 'total': 1}
        assert admin.delete(edit, params={'revision': current['revision']}).status_code == 409

        assert admin.put(edit, json=body).status_code == 409  # revision is now stale
        publish(admin, b, published=False)
        assert guest.get(public).json()['items'] == [body['items'][1]]
        assert guest.get(PUBLIC).json()['items'][0]['book_count'] == 1
        app.state.store.run('INSERT INTO removed_books VALUES(?, ?)', (a['id'], '2026-12-12'))
        assert guest.get(PUBLIC).json()['total'] == 0
        assert guest.get(public).status_code == 404
        # A live catalogue change does not erase the editor's original list.
        assert admin.get(edit).json()['items'] == body['items']
        withdrawn = admin.put(edit, json={**body, 'revision': current['revision'], 'published': False}).json()
        assert admin.delete(edit, params={'revision': withdrawn['revision']}).status_code == 204
        assert admin.get(edit).status_code == 404


def test_collection_validation_is_atomic(site):
    _, admin, _ = site
    book = imported(admin)
    draft = _draft([book])
    assert admin.post(ADMIN, json={**draft, 'title': '   '}).status_code == 422
    assert admin.post(ADMIN, json={**draft, 'items': draft['items'] * 2}).status_code == 422
    assert admin.post(ADMIN, json={**draft, 'items': [{'book_id': 'missing', 'note': '说明'}]}).status_code == 409
    assert admin.post(ADMIN, json={**draft, 'items': [], 'published': True}).status_code == 422
    assert admin.get(ADMIN).json()['items'] == []
