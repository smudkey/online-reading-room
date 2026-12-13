"""Private, account-scoped profile pictures."""
import hashlib

from fastapi import HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool

from .covers import UPLOAD_LIMIT, CoverError, jpeg_preview
from .web_accounts import require_user


def install_profile_routes(app, store):
    @app.get('/api/me/avatar')
    def avatar(request: Request, rev: str | None = None):
        user = require_user(store, request)
        row = store.one('SELECT revision,jpeg FROM web_user_avatars WHERE user_id=?', (user['id'],))
        if not row or (rev is not None and row['revision'] != rev):
            raise HTTPException(404, '尚未设置头像')
        return Response(row['jpeg'], media_type='image/jpeg', headers={'Cache-Control': 'no-store', 'Vary': 'Cookie'})

    @app.put('/api/me/avatar')
    async def set_avatar(request: Request):
        user = require_user(store, request)
        supported = {'image/jpeg', 'image/png', 'image/webp'}
        if request.headers.get('Content-Type','').split(';', 1)[0].lower() not in supported:
            raise HTTPException(422, '请选择 JPG、PNG 或 WebP 图片')
        image = bytearray()
        async for chunk in request.stream():
            if len(image) + len(chunk) > UPLOAD_LIMIT:
                raise HTTPException(413, '头像图片不能超过 2 MB')
            image.extend(chunk)
        try:
            jpeg = await run_in_threadpool(jpeg_preview, bytes(image))
        except (CoverError, ValueError) as exc:
            raise HTTPException(422, '无法读取头像，请换一张 JPG、PNG 或 WebP 图片') from exc
        revision = hashlib.sha256(jpeg).hexdigest()[:24]
        store.run('''INSERT INTO web_user_avatars(user_id,revision,jpeg) VALUES(?,?,?)
                     ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,jpeg=excluded.jpeg''',
                  (user['id'], revision, jpeg))
        return {'avatar_revision': revision}

    @app.delete('/api/me/avatar')
    def reset_avatar(request: Request):
        user = require_user(store, request)
        store.run('DELETE FROM web_user_avatars WHERE user_id=?', (user['id'],))
        return {'avatar_revision': None}
