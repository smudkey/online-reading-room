from fastapi.testclient import TestClient

from test_web_catalog import imported, publish, site


def paths(book):
    bid = book['id']
    return f'/api/public/books/{bid}/comments', f'/api/books/{bid}/comments'


def test_comments_are_public_per_book_and_manageable_by_owner_or_admin(site):
    app, admin, alice = site
    with TestClient(app, headers={'X-Requested-With': 'NASReader'}) as guest, TestClient(
        app, headers={'X-Requested-With': 'NASReader'}
    ) as bob:
        bob.post('/api/auth/register', json={
            'username': '读者-乙', 'email': 'bob@example.com', 'password': 'reader-strong-password',
        }).raise_for_status()
        book, other_book = imported(admin), imported(admin, 'other.txt', b'other book')
        publish(admin, book)  # Commenting does not grant VIP reading access.
        publish(admin, other_book)
        feed, write = paths(book)
        other_feed, other_write = paths(other_book)
        assert guest.post(write, json={'text': '匿名留言'}).status_code == 401
        denied_origin = alice.post(write, json={'text': '跨站留言'}, headers={'Origin': 'https://other.invalid'})
        assert denied_origin.status_code == 403
        reply = alice.post(write, json={'text': '  推荐这一章。\n第二段 <示例>  '})
        assert reply.status_code == 201, reply.text
        comment = reply.json()
        assert comment['text'] == '推荐这一章。\n第二段 <示例>'
        assert comment['can_edit'] and comment['can_delete']
        expected = {'id', 'text', 'author', 'created_at', 'edited_at', 'can_edit', 'can_delete'}
        public = guest.get(feed).json()
        assert public['total'] == 1
        assert set(public['items'][0]) == expected
        assert public['items'][0]['author'] == 'alice'
        assert not public['items'][0]['can_edit'] and not public['items'][0]['can_delete']
        assert guest.get(feed).headers['cache-control'] == 'no-store'
        assert guest.get(other_feed).json()['items'] == []
        assert alice.get(feed).json()['items'][0]['can_edit']
        cid = comment['id']
        assert bob.patch(f'{write}/{cid}', json={'text': '改他人留言'}).status_code == 403
        assert bob.delete(f'{write}/{cid}').status_code == 403
        assert alice.patch(f'{other_write}/{cid}', json={'text': '跨书修改'}).status_code == 404
        edited = alice.patch(f'{write}/{cid}', json={'text': '更新后的感想'}).json()
        assert edited['edited_at'] and edited['created_at'] == comment['created_at']
        assert guest.get(feed).json()['items'][0]['text'] == '更新后的感想'
        assert not admin.get(feed).json()['items'][0]['can_edit']
        assert admin.get(feed).json()['items'][0]['can_delete']
        assert admin.patch(f'{write}/{cid}', json={'text': '代改'}).status_code == 403
        assert admin.delete(f'{write}/{cid}').status_code == 204
        assert guest.get(feed).json()['total'] == 0
        audit = app.state.store.one("SELECT action FROM web_audit WHERE target=?", (cid,))
        assert audit['action'] == 'comment_removed'
        new_id = alice.post(write, json={'text': '我的第二条留言'}).json()['id']
        assert alice.delete(f'{write}/{new_id}').status_code == 204
        assert guest.get(feed).json()['items'] == []


def test_comments_validate_content_and_respect_catalogue_visibility(site):
    app, admin, alice = site
    with TestClient(app) as guest:
        book = imported(admin)
        feed, write = paths(book)
        assert guest.get(feed).status_code == 404
        assert alice.post(write, json={'text': '隐藏图书'}).status_code == 404
        publish(admin, book)
        for invalid in ('   ', '字' * 1001, '隐藏\x00内容', 4, ['内容']):
            assert alice.post(write, json={'text': invalid}).status_code == 422
        cid = alice.post(write, json={'text': '好' * 1000}).json()['id']
        app.state.store.run('INSERT INTO removed_books VALUES(?,?)', (book['id'], '2026-12-11'))
        assert guest.get(feed).status_code == 404
        assert alice.patch(f'{write}/{cid}', json={'text': '已下架'}).status_code == 404
        assert alice.delete(f'{write}/{cid}').status_code == 404


def test_comment_pagination_survives_deleting_the_cursor_item(site):
    app, admin, alice = site
    book = imported(admin)
    publish(admin, book)
    feed, write = paths(book)
    ids = [alice.post(write, json={'text': text}).json()['id'] for text in ('第一条', '第二条', '第三条')]
    first = alice.get(feed, params={'limit': 1}).json()
    assert first['total'] == 3 and first['items'][0]['id'] == ids[2]
    assert alice.delete(f'{write}/{ids[2]}').status_code == 204
    second = alice.get(feed, params={'limit': 1, 'before': first['next_cursor']}).json()
    assert second['total'] == 2 and second['items'][0]['id'] == ids[1]
    third = alice.get(feed, params={'limit': 1, 'before': second['next_cursor']}).json()
    assert third['items'][0]['id'] == ids[0] and third['next_cursor'] is None
    assert alice.get(feed, params={'before': '非法时间'}).status_code == 422
