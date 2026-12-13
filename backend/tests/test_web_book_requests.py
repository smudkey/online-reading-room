from fastapi.testclient import TestClient

from test_web_catalog import imported, publish, site


OWN = '/api/me/book-requests'
QUEUE = '/api/admin/book-requests'


def test_book_request_follows_publication_and_keeps_reader_data_private(site):
    app, admin, reader = site
    with TestClient(app, headers={'X-Requested-With': 'NASReader'}) as other:
        body = {'title': '《城市的线索》', 'author': '甲', 'note': '私下给管理员的补充。'}
        assert other.get(OWN).status_code == 401
        assert other.post('/api/auth/register', json={
            'username': 'another-acquisition-reader', 'email': 'another@example.com',
            'password': 'QA-reader-password-2026!',
        }).status_code in (200, 201)
        response = reader.post(OWN, json=body)
        assert response.status_code == 201, response.text
        record = response.json()
        rid = record['id']
        assert record['status'] == 'pending'
        assert reader.post(OWN, json={**body, 'title': '城市的线索'}).status_code == 409
        assert other.get(OWN).json() == {'items': [], 'total': 0}
        assert other.post(f'{OWN}/{rid}/withdraw').status_code == 404
        assert reader.get(QUEUE).status_code == 403
        assert reader.patch(f'{QUEUE}/{rid}', json={'revision': 1, 'status': 'planned'}).status_code == 403
        assert admin.get(QUEUE, params={'status': 'pending'}).json()['items'][0]['note'] == body['note']
        book = imported(admin)
        request = {'revision': 1, 'status': 'added', 'book_id': book['id'], 'reply': '已收录'}
        assert admin.patch(f'{QUEUE}/{rid}', json=request).status_code == 409
        accepted = admin.patch(f'{QUEUE}/{rid}', json={'revision': 1, 'status': 'planned', 'reply': '正在核对版本'})
        assert accepted.status_code == 200, accepted.text
        assert reader.get(OWN).json()['items'][0]['reply'] == '正在核对版本'
        assert admin.patch(f'{QUEUE}/{rid}', json=request).status_code == 409
        request['revision'] = accepted.json()['revision']
        publish(admin, book, access_mode='vip')
        added = admin.patch(f'{QUEUE}/{rid}', json=request)
        assert added.status_code == 200, added.text
        assert reader.get(OWN).json()['items'][0]['book_id'] == book['id']
        assert reader.get(f"/api/versions/{book['versions'][0]['id']}/file").status_code == 403
        publish(admin, book, published=False)
        unseen = reader.get(OWN).json()['items'][0]
        assert unseen['status'] == 'added' and unseen['book_id'] is None
        assert reader.post(f'{OWN}/{rid}/withdraw').status_code == 409


def test_book_request_validation_pagination_isbn_and_withdrawal(site):
    _, admin, reader = site
    assert reader.post(OWN, json={'title': '  《》  '}).status_code == 422
    assert reader.post(OWN, json={'title': '未收录', 'isbn': '123'}).status_code == 422
    assert reader.post(OWN, json={'title': '未收录', 'note': '字' * 601}).status_code == 422
    one = reader.post(OWN, json={'title': '不同语言的版名', 'isbn': '0-306-40615-2'}).json()
    assert reader.post(OWN, json={'title': '另一个版名', 'isbn': '9780306406157'}).status_code == 409
    assert reader.post(f"{OWN}/{one['id']}/withdraw").json()['status'] == 'withdrawn'
    assert reader.post(OWN, json={'title': '另一个版名', 'isbn': '9780306406157'}).status_code == 201
    assert reader.get(OWN, params={'limit': 1, 'offset': 1}).json()['total'] == 2
    assert admin.get(QUEUE, params={'status': 'withdrawn'}).json()['total'] == 1
    assert admin.patch(f"{QUEUE}/{one['id']}", json={'revision': 2, 'status': 'declined'}).status_code == 409
