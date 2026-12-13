import io

from PIL import Image

from test_web_catalog import site


def test_avatar_is_private_and_updates_login_metadata(site):
    _, admin, reader = site
    address = '/api/me/avatar'
    assert reader.get(address).status_code == 404
    bits = io.BytesIO()
    Image.new('RGB', (48, 48), '#21603a').save(bits, format='PNG')
    saved = reader.put(address, content=bits.getvalue(), headers={'Content-Type':'image/png'})
    assert saved.status_code == 200, saved.text
    revision = saved.json()['avatar_revision']
    assert reader.get('/api/auth/status').json()['user']['avatar_revision'] == revision
    image = reader.get(address)
    assert image.content.startswith(b'\xff\xd8')
    assert image.headers['cache-control'] == 'no-store'
    assert admin.get(address, params={'rev':revision}).status_code == 404
    rejected = reader.put(address, content=b'<svg/>', headers={'Content-Type':'image/svg+xml'})
    assert rejected.status_code == 422
    assert reader.get('/api/auth/status').json()['user']['avatar_revision'] == revision
    assert reader.delete(address).status_code == 200
    assert reader.get(address).status_code == 404
    assert not reader.get('/api/auth/status').json()['user'].get('avatar_revision')
