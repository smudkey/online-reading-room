import json
from pathlib import Path

from test_web_catalog import imported, site


URL = '/api/admin/books/publication-batch'


def test_publish_and_return_to_draft_preserve_policy_and_audit(site):
    app, admin, reader = site
    first = imported(admin, 'first.txt', b'first prepared book')
    second = imported(admin, 'second.txt', b'second prepared book')
    ids = [first['id'], second['id']]
    admin.patch(f"/api/admin/books/{first['id']}/policy", json={
        'access_mode':'free', 'preview_pages':2, 'preview_chars':120,
    }).raise_for_status()
    request = {'book_ids': ids, 'published': True}
    assert reader.post(URL, json=request).status_code == 403
    result = admin.post(URL, json=request)
    assert result.status_code == 200, result.text
    assert result.json() == {'changed':ids, 'unchanged':[], 'published':True}
    public = {book['id']: book['access'] for book in reader.get('/api/public/catalog').json()['books']}
    assert public[first['id']]['mode']=='free' and public[first['id']]['preview_chars']==120
    assert public[second['id']]['mode']=='vip'
    assert admin.post(URL, json=request).json()['unchanged']==ids
    returned = admin.post(URL, json={**request,'published':False})
    assert returned.status_code == 200 and returned.json()['changed']==ids
    assert reader.get('/api/public/catalog').json()['books']==[]
    logs = app.state.store.rows("SELECT details FROM web_audit WHERE action='book.bulk_publication'")
    assert len(logs)==2
    assert json.loads(logs[0]['details'])['book_ids']==ids
    assert admin.get(f"/api/books/{first['id']}").json()['access']['preview_pages']==2


def test_batch_blocks_invalid_books_atomically(site):
    app, admin, reader = site
    good = imported(admin, 'ok.txt', b'available file text')
    broken = imported(admin, 'lost.txt', b'file to remove from scratch')
    Path(broken['versions'][0]['path']).unlink()
    ids=[good['id'],broken['id']]
    result = admin.post(URL, json={'book_ids':ids,'published':True})
    assert result.status_code==409, result.text
    assert reader.get('/api/public/catalog').json()['books']==[]
    assert not app.state.store.rows("SELECT id FROM web_audit WHERE action='book.bulk_publication'")
    assert admin.post(URL, json={'book_ids':[good['id'],good['id']],'published':True}).status_code==422
