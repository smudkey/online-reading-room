import io

from pypdf import PdfReader, PdfWriter

from test_web_catalog import imported, publish, site


def test_single_book_access_uses_default_preview_and_is_revocable(site):
    app, admin, reader = site
    writer = PdfWriter()
    for _ in range(17):
        writer.add_blank_page(150, 200)
    original = io.BytesIO()
    writer.write(original)
    pdf = admin.post('/api/upload', files={'file': ('subscribed.pdf', original.getvalue())},
                     data={'workbench': 'true'}).raise_for_status().json()
    assert pdf['access']['preview_pages'] == 15
    bid, vid = pdf['id'], pdf['versions'][0]['id']
    reader_id = reader.get('/api/auth/status').json()['user']['id']
    base = f'/api/admin/books/{bid}'
    endpoint = base + f'/grants/{reader_id}'
    assert reader.get(base + '/grant-candidates?q=alice').status_code == 403
    assert reader.put(endpoint).status_code == 403
    assert admin.get(base + '/grant-candidates?q=alice').raise_for_status().json()[0]['user_id'] == reader_id
    assert admin.put(endpoint).raise_for_status().json()['changed']
    assert not admin.put(endpoint).raise_for_status().json()['changed']
    assert reader.get(f'/api/books/{bid}').status_code == 404
    assert admin.get(base + '/grants').json()[0]['user_id'] == reader_id
    assert admin.delete(endpoint).raise_for_status().json()['changed']
    admin.patch(base + '/policy', json={'published': True, 'access_mode': 'vip'}).raise_for_status()
    other = publish(admin, imported(admin, 'other-book.txt', b'Unrelated book.'))
    file_url = f'/api/versions/{vid}/file'
    assert len(PdfReader(io.BytesIO(reader.get(file_url).raise_for_status().content)).pages) == 15
    assert len(reader.get(f'/api/versions/{vid}/content').raise_for_status().json()['sections']) == 15

    assert admin.put(endpoint).raise_for_status().json()['changed']
    assert reader.get(f'/api/books/{bid}').json()['access']['can_read_full']
    library = {book['id']: book for book in reader.get('/api/books').json()['books']}
    assert library[bid]['access']['can_read_full'] and not library[other['id']]['access']['can_read_full']
    assert reader.get(file_url).raise_for_status().content == original.getvalue()
    assert len(reader.get(f'/api/versions/{vid}/content').json()['sections']) == 17
    assert not reader.get('/api/auth/status').json()['membership']['active']

    assert admin.delete(endpoint).raise_for_status().json()['changed']
    assert not reader.get(f'/api/books/{bid}').json()['access']['can_read_full']
    assert len(PdfReader(io.BytesIO(reader.get(file_url).raise_for_status().content)).pages) == 15
    assert [row['action'] for row in app.state.store.rows(
        'SELECT action FROM web_audit WHERE action LIKE ?', ('book.reader_access_%',))].count('book.reader_access_granted') == 2
