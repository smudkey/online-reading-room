import base64
import io
from datetime import datetime

from fastapi.testclient import TestClient
from PIL import Image

from test_web_catalog import site


ADMIN = '/api/admin/notices'
PUBLIC = '/api/public/notices'


def notice(**overrides):
    return {'kind': 'announcement', 'title': '馆藏更新', 'body': '本周新增一批馆藏。', **overrides}


def test_scheduled_priority_and_audience_apply_on_public_reads(site, monkeypatch):
    from app import web_notices
    app, admin, reader = site
    today = [datetime(2026, 12, 12, 9, 0, tzinfo=web_notices.ZONE)]
    monkeypatch.setattr(web_notices, 'clock', lambda: today[0])

    def create(**fields):
        return admin.post(ADMIN, json=notice(**fields)).raise_for_status().json()

    draft = create(title='未发布')
    low = create(status='published', placement='both', priority=10)
    timed = create(title='计划公告', placement='home', status='published', priority=90,
                   starts_at='2026-12-12T10:00', ends_at='2026-12-12T11:00')
    ad = create(kind='ad', status='published', placement='catalogue', audience='reader', locale='en',
                cta_label='Find books', cta_url='#/catalogue')
    assert (draft['state'], timed['state']) == ('draft', 'scheduled')
    with TestClient(app) as visitor:
        assert visitor.get(ADMIN).status_code == 401
        assert visitor.get(PUBLIC).raise_for_status().json()['announcement']['id'] == low['id']
        assert visitor.get(PUBLIC, params={'placement': 'catalogue', 'locale': 'en'}).json()['ad'] is None
    assert reader.get(ADMIN).status_code == 403
    assert reader.post(ADMIN, json=notice()).status_code == 403
    assert reader.get(PUBLIC, params={'placement': 'catalogue', 'locale': 'en'}).json()['ad']['id'] == ad['id']
    assert reader.get(PUBLIC, params={'placement': 'catalogue', 'locale': 'zh-CN'}).json()['ad'] is None
    today[0] = today[0].replace(hour=10)
    public = reader.get(PUBLIC).raise_for_status()
    assert public.headers['cache-control'] == 'no-store'
    assert public.json()['announcement']['id'] == timed['id']
    assert 'status' not in public.json()['announcement']
    today[0] = today[0].replace(hour=11)
    assert reader.get(PUBLIC).json()['announcement']['id'] == low['id']
    assert any(item['state']=='expired' and item['id']==timed['id'] for item in admin.get(ADMIN).json())


def test_images_not_public_until_eligible_and_edits_are_versioned(site):
    app, admin, reader = site
    image = io.BytesIO()
    Image.new('RGB', (480, 200), 'navy').save(image, 'PNG')
    body = notice(kind='ad', audience='reader', cta_label='了解更多', cta_url='https://example.com/books',
                  image=base64.b64encode(image.getvalue()).decode())
    draft = admin.post(ADMIN, json=body).raise_for_status().json()
    url = f"{PUBLIC}/{draft['id']}/image"
    assert reader.get(url, params={'rev': draft['revision']}).status_code == 404
    route = ADMIN+'/'+draft['id']
    body.pop('image')
    current = admin.put(route, json={**body, 'revision': draft['revision'], 'status': 'published'}).raise_for_status().json()
    assert current['has_image'] and current['revision'] == draft['revision']+1
    assert admin.put(route, json={**body, 'revision': draft['revision']}).status_code == 409
    picture = reader.get(url, params={'rev': current['revision']}).raise_for_status()
    assert picture.headers['content-type'] == 'image/jpeg'
    assert picture.headers['cache-control'] == 'no-store'
    with TestClient(app) as visitor:
        assert visitor.get(url, params={'rev': current['revision']}).status_code == 404
    paused = admin.put(route, json={**body, 'revision': current['revision'], 'status': 'paused'}).raise_for_status().json()
    assert paused['state'] == 'paused'
    assert reader.get(url, params={'rev': current['revision']}).status_code == 404
    assert reader.get(PUBLIC).json()['ad'] is None
    for fields in [
        {'cta_label':'打开', 'cta_url':'javascript:alert(1)'},
        {'cta_label':'打开', 'cta_url':'https://user@example.com/'},
        {'starts_at':'2026-12-13T10:00', 'ends_at':'2026-12-12T10:00'},
        {'kind':'ad', 'status':'published'},
    ]:
        assert admin.post(ADMIN, json=notice(**fields)).status_code == 422
