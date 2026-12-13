"""First-party notices and ads, with scoped publication and hosted images."""
import base64
import binascii
from datetime import datetime
import re
from typing import Literal
from urllib.parse import urlsplit, urlunsplit
from zoneinfo import ZoneInfo

from fastapi import HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from .covers import CoverError, jpeg_preview
from .storage import now, uid
from .web_accounts import audit, current_user, require_admin


ZONE = ZoneInfo('Asia/Shanghai')
ADMIN = '/api/admin/notices'
PUBLIC = '/api/public/notices'
NO_STORE = {'Cache-Control': 'no-store', 'Vary': 'Cookie'}
IMAGE_LIMIT = 512 * 1024
_MINUTE = '%Y-%m-%dT%H:%M'
_INTERNAL = re.compile(r'#/(?:library|catalogue|topics|authors|membership|help|collections(?:/[a-f0-9]{32})?|book/[a-f0-9]{32})(?:\?[^\s#]{1,700})?')
_COLUMNS = 'id,revision,kind,title,body,placement,audience,locale,priority,status,starts_at,ends_at,cta_label,cta_url,updated'
_LIVE = "status='published' AND (starts_at IS NULL OR starts_at<=?) AND (ends_at IS NULL OR ends_at>?) AND audience IN ('all',?)"


class NoticeForm(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    kind: Literal['announcement', 'ad']
    title: str = Field(min_length=1, max_length=80)
    body: str = Field(min_length=1, max_length=360)
    placement: Literal['home', 'catalogue', 'both'] = 'home'
    audience: Literal['all', 'guest', 'reader'] = 'all'
    locale: Literal['all', 'zh-CN', 'en'] = 'all'
    priority: int = Field(default=50, ge=0, le=100, strict=True)
    status: Literal['draft', 'published', 'paused'] = 'draft'
    starts_at: str | None = Field(default=None, max_length=16)
    ends_at: str | None = Field(default=None, max_length=16)
    cta_label: str = Field(default='', max_length=24)
    cta_url: str = Field(default='', max_length=1024)
    image: str | None = Field(default=None, max_length=4 * ((IMAGE_LIMIT+2)//3))


class NoticeUpdate(NoticeForm):
    revision: int = Field(ge=1, strict=True)


def clock():
    return datetime.now(ZONE)


def _when():
    return clock().astimezone(ZONE).strftime(_MINUTE)


def _local_minute(value):
    if not value:
        return None
    try:
        if datetime.strptime(value, _MINUTE).strftime(_MINUTE) == value:
            return value
    except ValueError:
        pass
    raise HTTPException(422, '日期或时间无效，请填写北京时间')


def _destination(value):
    if not value:
        return ''
    if not re.search(r'[\s\\\x00-\x1f\x7f]', value) and _INTERNAL.fullmatch(value):
        return value
    if not re.search(r'[\s\\\x00-\x1f\x7f]', value):
        try:
            target = urlsplit(value)
            host, port = target.hostname, target.port
            if target.scheme == 'https' and host and '%' not in host and target.username is None and target.password is None:
                # Normalize the scheme. This URL is shown as a link and never fetched by the server.
                return urlunsplit(target)
        except ValueError:
            pass
    raise HTTPException(422, '请填写 HTTPS 链接或站内地址，例如 #/catalogue')


def _fields(form):
    data = form.model_dump(exclude={'revision', 'image'})
    if '\n' in data['title'] or '\r' in data['title']:
        raise HTTPException(422, '标题请填写在一行')
    start, end = _local_minute(data['starts_at']), _local_minute(data['ends_at'])
    if start and end and end <= start:
        raise HTTPException(422, '结束时间须晚于开始时间')
    data.update(starts_at=start, ends_at=end, cta_url=_destination(data['cta_url']))
    if bool(data['cta_label']) != bool(data['cta_url']):
        raise HTTPException(422, '按钮文字和链接须同时填写')
    if data['kind'] == 'ad' and data['status'] == 'published' and not data['cta_url']:
        raise HTTPException(422, '发布广告前请填写按钮文字和链接')
    if form.kind == 'announcement':
        if form.image:
            raise HTTPException(422, '公告用文字和链接展示，图片只用于广告')
        data['image_jpeg'] = None
    elif 'image' in form.model_fields_set:
        if form.image is None:
            data['image_jpeg'] = None
        else:
            try:
                raw = base64.b64decode(form.image, validate=True)
                if len(raw) > IMAGE_LIMIT:
                    raise CoverError('图片超过大小限制')
                data['image_jpeg'] = jpeg_preview(raw)
            except (CoverError, ValueError, binascii.Error) as exc:
                raise HTTPException(422, '请选择有效的 JPEG、PNG 或 WebP 图片，上传数据最多 512 KB') from exc
    return data


def _admin_payload(row, when):
    item = dict(row)
    if row['status'] != 'published':
        state = row['status']
    elif row['ends_at'] and row['ends_at'] <= when:
        state = 'expired'
    elif row['starts_at'] and row['starts_at'] > when:
        state = 'scheduled'
    else:
        state = 'active'
    return {**item, 'has_image': bool(item['has_image']), 'state': state}


def _public_payload(row):
    if not row:
        return None
    content = {key: row[key] for key in ('id', 'revision', 'kind', 'title', 'body', 'cta_label', 'cta_url')}
    content['has_image'] = bool(row['has_image'])
    return content


def install_notice_routes(app, store):
    with store.db() as db:
        db.executescript('''
            CREATE TABLE IF NOT EXISTS web_site_notices(
                id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 1,
                kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
                placement TEXT NOT NULL, audience TEXT NOT NULL, locale TEXT NOT NULL,
                priority INTEGER NOT NULL, status TEXT NOT NULL, starts_at TEXT, ends_at TEXT,
                cta_label TEXT NOT NULL, cta_url TEXT NOT NULL, updated TEXT NOT NULL,
                image_jpeg BLOB CHECK(length(image_jpeg)<=92160));
            CREATE INDEX IF NOT EXISTS web_site_notices_live ON web_site_notices(status,kind,priority DESC,updated DESC);
        ''')

    def row_for(db, notice_id):
        row = db.execute(f'SELECT {_COLUMNS},image_jpeg IS NOT NULL AS has_image FROM web_site_notices WHERE id=?', (notice_id,)).fetchone()
        if row is None:
            raise HTTPException(404, '公告或广告不存在')
        return row

    @app.get(ADMIN)
    def admin_list(request: Request, response: Response):
        require_admin(store, request)
        response.headers.update(NO_STORE)
        when = _when()
        with store.db() as db:
            return [_admin_payload(row, when) for row in db.execute(
                f'SELECT {_COLUMNS},image_jpeg IS NOT NULL AS has_image FROM web_site_notices ORDER BY updated DESC,id')]

    @app.post(ADMIN, status_code=201)
    def create(form: NoticeForm, request: Request):
        actor = require_admin(store, request)
        item = {'id': uid(), **_fields(form), 'updated': now()}
        with store.db() as db:
            keys = ','.join(item)
            placeholders = ','.join('?' for _ in item)
            db.execute(f'INSERT INTO web_site_notices({keys}) VALUES({placeholders})', tuple(item.values()))
            audit(db, actor['id'], 'site_notice.created', item['id'], {'kind': item['kind'], 'status': item['status']})
            return _admin_payload(row_for(db, item['id']), _when())

    @app.put(ADMIN+'/{notice_id}')
    def update(notice_id: str, form: NoticeUpdate, request: Request):
        actor = require_admin(store, request)
        fields = {**_fields(form), 'updated': now()}
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            current = row_for(db, notice_id)
            if current['revision'] != form.revision:
                raise HTTPException(409, '这条内容已被更新，请重新加载后编辑')
            assignments = ','.join(name+'=?' for name in fields)
            db.execute(f'UPDATE web_site_notices SET {assignments}, revision=revision+1 WHERE id=?',
                       (*fields.values(), notice_id))
            audit(db, actor['id'], 'site_notice.edited', notice_id, {'kind': fields['kind'], 'status': fields['status']})
            return _admin_payload(row_for(db, notice_id), _when())

    @app.get(ADMIN+'/{notice_id}/image')
    def admin_image(notice_id: str, request: Request):
        require_admin(store, request)
        with store.db() as db:
            row = db.execute('SELECT image_jpeg FROM web_site_notices WHERE id=?', (notice_id,)).fetchone()
        if not row or not row['image_jpeg']:
            raise HTTPException(404, '图片不存在', headers=NO_STORE)
        return Response(row['image_jpeg'], media_type='image/jpeg', headers=NO_STORE)

    @app.get(PUBLIC)
    def public_list(request: Request, response: Response, placement: Literal['home','catalogue'] = 'home',
                    locale: Literal['zh-CN','en'] = 'zh-CN'):
        when = _when()
        audience = 'reader' if current_user(store, request) else 'guest'
        response.headers.update(NO_STORE)
        with store.db() as db:
            db.execute('BEGIN')
            return {kind: _public_payload(db.execute(f'''SELECT {_COLUMNS},image_jpeg IS NOT NULL AS has_image
                FROM web_site_notices WHERE {_LIVE} AND kind=? AND placement IN ('both',?) AND locale IN ('all',?)
                ORDER BY priority DESC,updated DESC,id LIMIT 1''', (when, when, audience, kind, placement, locale)).fetchone())
                    for kind in ('announcement', 'ad')}

    @app.get(PUBLIC+'/{notice_id}/image')
    def public_image(notice_id: str, request: Request, rev: int = Query(ge=1, le=2**53-1)):
        when = _when()
        audience = 'reader' if current_user(store, request) else 'guest'
        with store.db() as db:
            row = db.execute(f'''SELECT image_jpeg FROM web_site_notices WHERE {_LIVE} AND id=? AND revision=?
                                AND kind='ad' ''', (when, when, audience, notice_id, rev)).fetchone()
        if not row or not row['image_jpeg']:
            raise HTTPException(404, '图片不存在', headers=NO_STORE)
        return Response(row['image_jpeg'], media_type='image/jpeg', headers=NO_STORE)
