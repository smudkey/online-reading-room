from test_web_catalog import imported, site


def test_publish_all_checks_snapshot_and_publishes_all_valid_drafts(site):
    app, admin, reader = site
    first = imported(admin, 'first.txt', b'First eligible original.')
    admin.patch(f"/api/admin/books/{first['id']}/policy", json={'access_mode': 'free'}).raise_for_status()
    second = imported(admin, 'second.txt', b'Second eligible original.')
    route = '/api/admin/books/publication-all'
    assert reader.get(route).status_code == 403
    initial = admin.get(route).raise_for_status().json()
    assert (initial['total'], initial['free'], initial['vip'], initial['blocked_count']) == (2, 1, 1, 0)
    third = imported(admin, 'broken.txt', b'Final edition needs review.')
    app.state.store.run("UPDATE versions SET error='source invalid' WHERE book_id=?", (third['id'],))
    assert admin.post(route, json={'snapshot': initial['snapshot']}).status_code == 409
    blocked = admin.get(route).json()
    assert blocked['total'] == 3 and blocked['blocked_count'] == 1
    assert admin.post(route, json={'snapshot': blocked['snapshot']}).status_code == 409
    assert reader.get('/api/public/catalog').json()['books'] == []
    admin.post('/api/admin/books/delete-drafts', json={'book_ids': [third['id']]}).raise_for_status()
    final = admin.get(route).json()
    assert admin.post(route, json={'snapshot': final['snapshot']}).raise_for_status().json() == {'published': 2}
    published = {b['id']: b['access'] for b in reader.get('/api/books').json()['books']}
    assert set(published) == {first['id'], second['id']}
    assert published[first['id']]['mode'] == 'free' and published[second['id']]['mode'] == 'vip'
    assert published[second['id']]['preview_pages'] == 15
