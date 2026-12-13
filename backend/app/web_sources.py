"""Administrator-only catalogue for a locally captured FN Share listing."""
import json
from pathlib import Path
import re

from fastapi import HTTPException, Request

from .web_accounts import require_admin


_FN_SHARE_URL = re.compile(r'https://share\.fnnas\.net/s/[a-zA-Z0-9_-]{8,64}')
_BOOK_EXTENSIONS = {'.pdf', '.epub', '.txt', '.md', '.markdown'}
_MAX_MANIFEST_BYTES = 512 * 1024


def fn_manifest(root):
    path = root / 'private-sources' / 'fn-share.json'
    if not path.is_file():
        return None
    with path.open('rb') as file:
        raw = file.read(_MAX_MANIFEST_BYTES + 1)
    if len(raw) > _MAX_MANIFEST_BYTES:
        raise ValueError('oversized source manifest')
    source = json.loads(raw)
    url = source.get('url', '') if isinstance(source, dict) else ''
    if not isinstance(url, str) or not _FN_SHARE_URL.fullmatch(url):
        raise ValueError('invalid FN Share URL')
    label, captured, files = source.get('label'), source.get('captured_at'), source.get('files')
    if not isinstance(label, str) or not isinstance(captured, str) or not isinstance(files, list) or len(files) > 4000:
        raise ValueError('invalid shared directory')
    items = []
    for row in files:
        if not isinstance(row, dict):
            continue
        name, size = row.get('name'), row.get('bytes')
        if (not isinstance(name, str) or not name or len(name) > 300 or name in ('.', '..')
                or any(c in name for c in ('/', '\\', '\x00')) or type(size) is not int or size < 0):
            continue
        suffix = Path(name).suffix.lower()
        items.append({'name': name, 'bytes': size, 'format': suffix.removeprefix('.'),
                      'supported': suffix in _BOOK_EXTENSIONS and 0 < size <= 300 * 1024 * 1024})
    return {'label': label[:120], 'url': url, 'captured_at': captured[:48], 'files': items}


def install_source_routes(app, store):
    @app.get('/api/admin/sources/fn-share')
    def fn_share(request: Request):
        require_admin(store, request)
        try:
            return fn_manifest(store.root)
        except (OSError, ValueError):
            raise HTTPException(503, '飞牛来源清单无法读取，请重新同步目录') from None
