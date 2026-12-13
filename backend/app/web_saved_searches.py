"""Private reusable catalogue filters, evaluated against the current library."""
import json
import secrets
from typing import Literal

from fastapi import HTTPException, Path, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .web_accounts import require_user, timestamp

LIMIT = 20
PATH = '/api/me/saved-searches'


class SearchFilters(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    q: str = Field('', max_length=200)
    category: str = Field('', max_length=240)
    author: str = Field('', max_length=240)
    series: str = Field('', max_length=240)
    format: str = Field('', max_length=32)
    access: Literal['all', 'free', 'vip'] = 'all'
    status: Literal['', 'to_read', 'reading', 'finished', 'favorite', 'read_later'] = ''
    sort: Literal['recent', 'title', 'relevance'] = 'recent'
    view: Literal['grid', 'list'] = 'grid'

    @field_validator('format')
    @classmethod
    def normalize_format(cls, value):
        return value.upper()

    def canonical(self):
        values = self.model_dump(exclude_defaults=True)
        if not self.q and self.sort == 'relevance':
            values.pop('sort', None)
        if not any((self.q, self.category, self.author, self.series, self.format, self.status, self.access != 'all')):
            raise HTTPException(422, '请先输入关键词或选择筛选条件。')
        return json.dumps(values, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


class SearchName(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=64)


class SavedSearchBody(SearchName):
    filters: SearchFilters


def _render(row):
    return {'id': row['id'], 'name': row['name'], 'filters': json.loads(row['filters'])}


def install_saved_search_routes(app, store):
    with store.db() as db:
        db.execute('''CREATE TABLE IF NOT EXISTS web_saved_searches (
            id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES web_users(id) ON DELETE CASCADE,
            name TEXT NOT NULL, filters TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(user_id,filters))''')

    @app.get(PATH)
    def list_searches(request: Request, response: Response):
        user = require_user(store, request)
        response.headers['Cache-Control'] = 'no-store'
        with store.db() as db:
            rows = db.execute('SELECT id,name,filters FROM web_saved_searches WHERE user_id=? ORDER BY created_at DESC,id',
                              (user['id'],))
            return {'searches': [_render(row) for row in rows], 'limit': LIMIT}

    @app.post(PATH, status_code=201)
    def create_search(body: SavedSearchBody, request: Request):
        user = require_user(store, request)
        filters = body.filters.canonical()
        search_id = secrets.token_hex(16)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            if db.execute('SELECT 1 FROM web_saved_searches WHERE user_id=? AND filters=?', (user['id'], filters)).fetchone():
                raise HTTPException(409, '这组条件已经保存。')
            if db.execute('SELECT COUNT(*) FROM web_saved_searches WHERE user_id=?', (user['id'],)).fetchone()[0] >= LIMIT:
                raise HTTPException(409, '已达到保存上限，请先移除一组条件。')
            db.execute('INSERT INTO web_saved_searches(id,user_id,name,filters,created_at) VALUES(?,?,?,?,?)',
                       (search_id, user['id'], body.name, filters, timestamp()))
        return _render({'id': search_id, 'name': body.name, 'filters': filters})

    @app.patch(PATH+'/{search_id}')
    def rename_search(body: SearchName, request: Request, search_id: str = Path(pattern=r'^[0-9a-f]{32}$')):
        user = require_user(store, request)
        with store.db() as db:
            row = db.execute('UPDATE web_saved_searches SET name=? WHERE user_id=? AND id=? RETURNING id,name,filters',
                             (body.name, user['id'], search_id)).fetchone()
            if row is None:
                raise HTTPException(404, '这组筛选条件已不存在。')
            return _render(row)

    @app.delete(PATH+'/{search_id}', status_code=204)
    def delete_search(request: Request, search_id: str = Path(pattern=r'^[0-9a-f]{32}$')):
        user = require_user(store, request)
        with store.db() as db:
            if db.execute('DELETE FROM web_saved_searches WHERE user_id=? AND id=?', (user['id'], search_id)).rowcount != 1:
                raise HTTPException(404, '这组筛选条件已不存在。')
        return Response(status_code=204)
