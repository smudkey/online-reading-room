from test_web_catalog import imported, publish, site
from test_covers import painted_pdf
from pypdf import PdfReader, PdfWriter
import io


def test_combined_edit_rejects_partial_save_and_requires_a_readable_source_to_publish(site):
    app, admin, reader = site
    book = imported(admin, 'entry.txt', b'Usable edition content.')
    bid = book['id']
    url = f'/api/admin/books/{bid}/editor'
    assert reader.patch(url, json={'metadata': {}, 'policy': {}}).status_code == 403
    payload = {'metadata': {'title': 'Updated book'}, 'policy': {'published': True, 'preview_pages': 0}}
    assert admin.patch(url, json=payload).status_code == 422
    assert admin.get(f'/api/books/{bid}').json()['title'] == book['title']
    assert reader.get(f'/api/books/{bid}').status_code == 404

    payload['policy']['preview_pages'] = 3
    edition = book['versions'][0]['id']
    app.state.store.run("UPDATE versions SET error='source failed' WHERE id=?", (edition,))
    assert admin.patch(url, json=payload).status_code == 409
    assert admin.get(f'/api/books/{bid}').json()['title'] == book['title']
    # Metadata can still be corrected while the file remains in need of repair.
    assert admin.patch(url, json={'metadata': payload['metadata'], 'policy': {}}).raise_for_status().json()['title'] == 'Updated book'
    app.state.store.run("UPDATE versions SET error='' WHERE id=?", (edition,))
    updated = admin.patch(url, json=payload).raise_for_status().json()
    assert updated['access']['published'] and updated['access']['preview_pages'] == 3
    assert reader.get(f'/api/books/{bid}').json()['title'] == 'Updated book'


def test_workbench_upload_reports_duplicates_without_withdrawing_published_book(site):
    _, admin, reader = site
    data = b'Identical content should keep its record and publication state.'
    upload = lambda name, content: admin.post('/api/upload', files={'file': (name, content)},
                                               data={'workbench': 'true'}).raise_for_status().json()
    first = upload('original.txt', data)
    assert first['import_status'] == 'new' and not first['access']['published']
    assert first['access']['mode'] == 'free'
    assert reader.get(f"/api/books/{first['id']}").status_code == 404
    edited = admin.patch(f"/api/admin/books/{first['id']}/editor",
                         json={'metadata': {}, 'policy': {'access_mode': 'vip'}}).raise_for_status().json()
    assert edited['access']['mode'] == 'vip' and not edited['access']['published']
    publish(admin, first)
    second = upload('duplicate.txt', data)
    assert second['import_status'] == 'duplicate' and second['id'] == first['id']
    assert second['access']['published'] and second['access']['mode'] == 'vip'
    assert reader.get(f"/api/books/{first['id']}").status_code == 200
    broken = upload('invalid.pdf', b'%PDF-1.6\ninvalid edition')
    assert broken['import_status'] == 'new'
    assert broken['versions'][0]['error'] and not broken['access']['published']


def test_delete_drafts_cancels_processing_and_blocks_reimport(site):
    from app.storage import now
    from app.structure import queue_layout

    app, admin, reader = site
    data = b'Unwanted draft edition.'
    upload = lambda name, content: admin.post('/api/upload', files={'file': (name, content)},
                                               data={'workbench': 'true'}).raise_for_status().json()
    draft = upload('draft.txt', data)
    public = publish(admin, upload('public.txt', b'Approved free edition.'), access_mode='free')
    assert reader.get(f"/api/books/{public['id']}").json()['access']['can_read_full']
    bid, vid = draft['id'], draft['versions'][0]['id']
    source = app.state.store.one('SELECT * FROM versions WHERE id=?', (vid,))
    store = app.state.store
    for jid, status, kind in [('queued-layout', 'queued', 'layout'), ('running-ocr', 'running', 'ocr')]:
        store.run('INSERT INTO jobs(id,type,version_id,status,created,updated) VALUES(?,?,?,?,?,?)',
                  (jid, kind, vid, status, now(), now()))
    delete = '/api/admin/books/delete-drafts'
    assert reader.post(delete, json={'book_ids': [bid]}).status_code == 403
    assert admin.post(delete, json={'book_ids': [bid, public['id']]}).status_code == 409
    assert not store.one('SELECT 1 FROM removed_books WHERE book_id=?', (bid,))
    assert admin.post(delete, json={'book_ids': [bid]}).raise_for_status().json() == {'changed': [bid], 'unchanged': []}
    assert admin.post(delete, json={'book_ids': [bid]}).raise_for_status().json() == {'changed': [], 'unchanged': [bid]}
    jobs = {job['id']: (job['status'], job['cancel']) for job in store.rows('SELECT id,status,cancel FROM jobs WHERE version_id=?', (vid,))}
    assert jobs == {'queued-layout': ('cancelled', 1), 'running-ocr': ('running', 1)}
    assert not queue_layout(store, source, refresh=True)
    assert admin.post('/api/jobs/queued-layout/retry').status_code == 404
    assert admin.get(f'/api/versions/{vid}/file').status_code == 404
    duplicate = upload('draft-copy.txt', data)
    assert duplicate['id'] == bid and duplicate['removed'] and duplicate['import_status'] == 'duplicate'
    assert admin.post('/api/books/restore', json={'book_ids': [bid]}).status_code == 200
    restored = admin.get(f'/api/books/{bid}').raise_for_status().json()
    assert not restored['removed'] and not restored['access']['published']


def test_original_description_and_refill_keep_existing_manual_changes(site):
    app, admin, reader = site
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(painted_pdf())))
    text = 'An edition description supplied by the publisher.'
    writer.add_metadata({'/Description': '<p>'+text+'</p>'})
    raw = io.BytesIO()
    writer.write(raw)
    book = imported(admin, 'with-description.pdf', raw.getvalue())
    assert book['description'] == text and book['cover']['state'] == 'ready'
    bid = book['id']
    app.state.store.run("UPDATE books SET description='' WHERE id=?", (bid,))
    app.state.store.run("DELETE FROM automatic_covers WHERE version_id=?", (book['versions'][0]['id'],))
    publish(admin, book)
    route = f'/api/admin/books/{bid}/extract-source'
    assert reader.post(route).status_code == 403
    restored = admin.post(route).raise_for_status().json()
    assert set(restored['filled']) == {'cover', 'description'}
    assert restored['book']['description'] == text and restored['book']['access']['published']
    admin.patch(f'/api/books/{bid}', json={'description': 'Manually edited.'}).raise_for_status()
    repeat = admin.post(route).raise_for_status().json()
    assert repeat['filled'] == [] and repeat['book']['description'] == 'Manually edited.'
