from contextlib import contextmanager

from test_web_catalog import imported, publish, site


def test_authenticated_catalog_has_bounded_reads_and_keeps_detail_contract(site, monkeypatch):
    app, admin, reader = site
    store = app.state.store
    with store.db() as db:
        db.executemany("INSERT INTO books(id,title,created,updated) VALUES(?,?,?,?)",
                       [(f'book-{i}', f'公开书 {i}', f'2026-12-{i:02}T00:00:00Z', '') for i in range(1,13)])
        db.executemany("INSERT INTO web_book_policies(book_id,access_mode,published) VALUES(?,'free',1)",
                       [(f'book-{i}',) for i in range(1,13)])
    draft = imported(admin, 'draft.txt', b'private draft body')
    removed = imported(admin, 'removed.txt', b'removed body')
    publish(admin, removed, access_mode='free')
    store.run('INSERT INTO removed_books VALUES(?,?)', (removed['id'], '2026-12-11'))
    first = 'book-1'
    reader.patch(f'/api/books/{first}/state', json={'read_later':True}).raise_for_status()
    before = reader.get(f'/api/books/{first}').json()
    db_calls = []
    connection = store.db

    @contextmanager
    def measured():
        db_calls.append(True)
        with connection() as db:
            yield db
    monkeypatch.setattr(store, 'db', measured)
    data = reader.get('/api/books').json()
    result = {book['id']:book for book in data['books']}
    assert len(result)==12 and result[first]==before
    assert draft['id'] not in result and removed['id'] not in result
    assert len(db_calls)<=6, len(db_calls)
    assert reader.get('/api/books?removed=true').json()['books']==[]
    assert {book['id'] for book in admin.get('/api/books?removed=true').json()['books']} == {removed['id']}
    assert draft['id'] in {book['id'] for book in admin.get('/api/admin/books').json()}
