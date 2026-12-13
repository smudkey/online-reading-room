import io
from datetime import datetime, timezone

from pypdf import PdfReader, PdfWriter

from test_web_catalog import site


def test_published_promotion_expires_into_fifteen_page_trial_without_a_job(site, monkeypatch):
    from app import web_catalog, web_public

    moment = [datetime(2026, 12, 13, 1, tzinfo=timezone.utc)]
    monkeypatch.setattr(web_catalog, 'utc_now', lambda: moment[0])
    monkeypatch.setattr(web_public, 'utc_now', lambda: moment[0])
    _, admin, reader = site
    writer = PdfWriter()
    for _ in range(17):
        writer.add_blank_page(150, 200)
    original = io.BytesIO()
    writer.write(original)
    book = admin.post('/api/upload', files={'file': ('limited.pdf', original.getvalue())},
                      data={'workbench': 'true'}).raise_for_status().json()
    bid, vid = book['id'], book['versions'][0]['id']
    route = f'/api/admin/books/{bid}/policy'
    assert admin.patch(route, json={'access_mode': 'vip', 'free_until': '2026-12-13T10:00:00'}).status_code == 422
    assert admin.patch(route, json={'access_mode': 'vip', 'free_until': '2026-12-13T09:00:00+08:00'}).status_code == 422
    schedule = {'access_mode': 'vip', 'free_until': '2026-12-13T10:00:00+08:00', 'preview_pages': 3}
    scheduled = admin.patch(route, json=schedule).raise_for_status().json()
    assert scheduled['access']['free_until'] == '2026-12-13T02:00:00Z' and not scheduled['access']['published']
    assert reader.get(f'/api/books/{bid}').status_code == 404
    assert admin.patch(route, json={'published': True}).status_code == 200
    catalogue = '/api/public/catalog'
    version = f'/api/versions/{vid}'
    assert reader.get(catalogue).json()['books'][0]['access']['mode'] == 'free'
    assert reader.get(f'/api/books/{bid}').json()['access']['can_read_full']
    assert reader.get(version + '/file').raise_for_status().content == original.getvalue()
    assert len(reader.get(version + '/content').json()['sections']) == 17

    moment[0] = datetime(2026, 12, 13, 2, tzinfo=timezone.utc)
    access = reader.get('/api/books').json()['books'][0]['access']
    assert access['mode'] == 'vip' and access['preview_pages'] == 15 and not access['can_read_full']
    assert reader.get(catalogue).json()['books'][0]['access']['mode'] == 'vip'
    assert len(reader.get(version + '/content').json()['sections']) == 15
    assert len(PdfReader(io.BytesIO(reader.get(version + '/file').raise_for_status().content)).pages) == 15

    rid = reader.get('/api/auth/status').json()['user']['id']
    admin.put(f'/api/admin/books/{bid}/grants/{rid}').raise_for_status()
    assert reader.get(version + '/file').raise_for_status().content == original.getvalue()
    options = admin.get(f'/api/books/{bid}').json()['access']
    assert options['mode'] == 'vip' and options['free_until'] == '2026-12-13T02:00:00Z'
    assert admin.patch(route, json={'access_mode': 'free', 'free_until': None}).status_code == 200
    assert reader.get(catalogue).json()['books'][0]['access']['mode'] == 'free'
