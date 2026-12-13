"""Discover and import books from a public HTTP directory listing."""
from collections import OrderedDict, deque
from dataclasses import dataclass, field
from email.message import Message
from html.parser import HTMLParser
import logging
from pathlib import PurePosixPath
import re
import threading
import time
from urllib.parse import unquote, urljoin, urlsplit, urlunsplit

from fastapi import HTTPException, Request

from .book_download import DownloadError, bounded_chunks, parse_address, remote_response
from .link_import import import_from_link
from .storage import uid
from .web_accounts import require_admin


BOOK_SUFFIXES = {'.pdf', '.epub', '.txt', '.md', '.markdown'}
INDEX_NAMES = {'index.html', 'index.htm'}
MAX_FILES, MAX_FOLDERS, MAX_DEPTH = 100, 32, 4
MAX_INDEX_BYTES = 1024 * 1024
MAX_BATCH_BYTES = 1024 * 1024 * 1024
MAX_BATCH_SECONDS = 20 * 60
_log = logging.getLogger(__name__)


def _segments(path):
    try:
        items = tuple(unquote(item, errors='strict') for item in (path or '/').strip('/').split('/') if item)
    except UnicodeError as exc:
        raise DownloadError(422, '目录路径包含无效编码') from exc
    if '//' in path or any(item in ('.', '..') or re.search(r'[/\\%;\x00-\x1f\x7f]', item) for item in items):
        raise DownloadError(422, '目录路径包含不支持的字符')
    return items


class DirectoryScope:
    def __init__(self, url):
        parts, host, _ = parse_address(url)
        path = _segments(parts.path)
        if path and PurePosixPath(path[-1]).suffix.lower() in BOOK_SUFFIXES:
            raise DownloadError(422, '这是图书文件地址，请切换到「单本直链」')
        self.root = path[:-1] if path and path[-1].lower() in INDEX_NAMES else path
        self.scheme, self.host = parts.scheme, host.lower()

    def guard(self, parts, host):
        path = _segments(parts.path)
        # A redirect is checked before connecting just like an extracted link.
        if (host.lower() != self.host or (self.scheme == 'https' and parts.scheme != 'https')
                or path[:len(self.root)] != self.root):
            raise DownloadError(422, '链接跳转到了所选目录之外，已跳过')


class DirectoryLinks(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links = []

    def handle_starttag(self, tag, attrs):
        if tag == 'a' and len(self.links) < 4000:
            address = next((value for name, value in attrs if name == 'href'), None)
            if address:
                self.links.append(address.strip())


def _fetch_directory(url, scope):
    with remote_response(url, guard=scope.guard, timeout=15) as (response, mime, deadline, parts, _):
        if mime not in ('text/html', 'application/xhtml+xml', ''):
            raise DownloadError(422, '地址未返回目录页，请粘贴能直接列出图书文件的网页链接')
        raw = b''.join(bounded_chunks(response, deadline, MAX_INDEX_BYTES, '目录页过大，请改为导入一个子目录'))
        message = Message()
        try:
            message['Content-Type'] = response.getheader('Content-Type') or 'text/html'
            html = raw.decode(message.get_content_charset() or 'utf-8-sig', errors='replace')
        except (ValueError, LookupError):
            html = raw.decode('utf-8-sig', errors='replace')
    parser = DirectoryLinks()
    parser.feed(html)
    parser.close()
    path = parts.path or '/'
    if path.rsplit('/', 1)[-1].lower() in INDEX_NAMES:
        path = path.rsplit('/', 1)[0] + '/'
    if not path.endswith('/'):
        path += '/'
    return urlunsplit((parts.scheme, parts.netloc, path, '', '')), parser.links


def _collect(url, scope, recursive, stop, warn):
    folders = deque([url])
    visited = set()
    files = OrderedDict()
    queued = set()
    capped = False
    while folders and not stop.is_set():
        if len(visited) >= MAX_FOLDERS or len(files) >= MAX_FILES:
            capped = True
            break
        current = folders.popleft()
        # Root redirects are allowed to add a slash or reach an index file.
        src_path = _segments(urlsplit(current).path)
        if src_path in visited:
            continue
        visited.add(src_path)
        try:
            base_url, links = _fetch_directory(current, scope)
        except DownloadError as exc:
            if current == url:
                raise
            warn(f'{(src_path[-1] if src_path else "子文件夹")[:120]}：{exc}')
            continue
        base = _segments(urlsplit(base_url).path)
        for href in links:
            if not href or href.startswith('#') or stop.is_set():
                continue
            try:
                address = urljoin(base_url, href)
                parts, host, _ = parse_address(address)
                scope.guard(parts, host)
                path = _segments(parts.path)
            except (ValueError, DownloadError):
                continue
            # Only follow actual children, never breadcrumbs, sorting links
            # or links to a deeper, unrelated location in a generic HTML page.
            if len(path) != len(base) + 1 or path[:-1] != base:
                continue
            address = urlunsplit((parts.scheme, parts.netloc, parts.path, parts.query, ''))
            if parts.path.endswith('/'):
                if recursive and path not in queued and path not in visited:
                    if len(path) - len(scope.root) <= MAX_DEPTH and len(queued) < MAX_FOLDERS - 1:
                        folders.append(address)
                        queued.add(path)
                    else:
                        capped = True
            elif PurePosixPath(path[-1]).suffix.lower() in BOOK_SUFFIXES:
                if path not in files:
                    if len(files) == MAX_FILES:
                        capped = True
                        break
                    files[path] = address
    if capped:
        warn(f'已达到扫描上限（{MAX_FILES} 本、{MAX_FOLDERS} 个目录或 {MAX_DEPTH} 层子目录）。可单独导入其余子目录。')
    return [(path[-1][:240], address) for path, address in files.items()]


@dataclass
class FolderJob:
    owner: str
    id: str = field(default_factory=uid)
    status: str = 'scanning'
    total: int = 0
    current: str = ''
    message: str = ''
    items: list = field(default_factory=list)
    warnings: list = field(default_factory=list)
    stop: threading.Event = field(default_factory=threading.Event)

    def snapshot(self):
        completed = len(self.items)
        imported = sum(item['status'] == 'imported' for item in self.items)
        duplicates = sum(item['status'] == 'duplicate' for item in self.items)
        return {'id': self.id, 'status': self.status, 'total': self.total, 'processed': completed,
                'imported': imported, 'duplicates': duplicates, 'failed': completed - imported - duplicates,
                'stopping': self.stop.is_set() and self.status in ('scanning', 'importing'),
                'current': self.current, 'message': self.message, 'items': list(self.items), 'warnings': list(self.warnings)}


class FolderImports:
    def __init__(self, store):
        self.store = store
        self.lock = threading.Lock()
        self.latest = OrderedDict()
        self.active = None

    def start(self, owner, url, recursive):
        try:
            scope = DirectoryScope(url)
        except DownloadError as exc:
            raise HTTPException(exc.status, str(exc)) from exc
        with self.lock:
            if self.active is not None:
                raise HTTPException(409, '已有文件夹正在导入，请等当前任务结束')
            job = FolderJob(owner)
            self.latest[owner] = job
            self.latest.move_to_end(owner)
            if len(self.latest) > 24:
                self.latest.popitem(last=False)
            self.active = job.id
            thread = threading.Thread(target=self._run, args=(job, url, scope, recursive), daemon=True, name='reader-folder-import')
            try:
                thread.start()
            except Exception:
                self.active = None
                self.latest.pop(owner, None)
                raise
            return job.snapshot()

    def state(self, owner, job_id=None, *, stop=False):
        with self.lock:
            job = self.latest.get(owner)
            if job_id is not None and (not job or job_id != job.id):
                raise HTTPException(404, '任务不存在，服务重启后可重新扫描目录')
            if stop and job.status in ('scanning', 'importing'):
                job.stop.set()
            return job.snapshot() if job else None

    def _run(self, job, url, scope, recursive):
        state, message = 'completed', ''
        cutoff = time.monotonic() + MAX_BATCH_SECONDS
        used = 0

        def warn(text):
            with self.lock:
                if len(job.warnings) < 40:
                    job.warnings.append(text)

        def consume(size):
            nonlocal used
            used += size

        try:
            files = _collect(url, scope, recursive, job.stop, warn)
            with self.lock:
                job.total = len(files)
                if files:
                    job.status = 'importing'
            if not files:
                message = '未找到 PDF、EPUB、TXT 或 Markdown 文件。请确认链接打开后能直接看到文件列表。'
            for name, address in files:
                if job.stop.is_set():
                    break
                if used >= MAX_BATCH_BYTES or time.monotonic() >= cutoff:
                    warn('已达到单批导入容量（1 GB）或运行时限。已经完成的导入仍然保留。')
                    break
                with self.lock:
                    job.current = name
                try:
                    bid, _, duplicate = import_from_link(self.store, job.owner, address, guard=scope.guard,
                                                         byte_limit=MAX_BATCH_BYTES - used, consume=consume,
                                                         draft_access_mode='free')
                    item = {'name': name, 'status': 'duplicate' if duplicate else 'imported', 'book_id': bid}
                except (DownloadError, HTTPException) as exc:
                    item = {'name': name, 'status': 'failed', 'message': str(exc.detail) if isinstance(exc, HTTPException) else str(exc)}
                except Exception:
                    _log.exception('Folder import could not store an edition (job %s)', job.id)
                    item = {'name': name, 'status': 'failed', 'message': '文件无法入库，请单独重试'}
                with self.lock:
                    job.items.append(item)
        except DownloadError as exc:
            state, message = 'failed', str(exc)
        except Exception:
            _log.exception('Could not scan folder (job %s)', job.id)
            state, message = 'failed', '无法扫描目录，请检查链接后重试'
        finally:
            with self.lock:
                job.status = 'cancelled' if job.stop.is_set() else state
                job.message = '已停止，已经导入的图书仍保留为草稿。' if job.stop.is_set() else message
                job.current = ''
                self.active = None


def install_folder_import(app, store):
    imports = FolderImports(store)

    @app.get('/api/admin/books/import-folder')
    def recent_folder(request: Request):
        return imports.state(require_admin(store, request)['id'])

    @app.post('/api/admin/books/import-folder', status_code=202)
    def start_folder(body: dict, request: Request):
        user = require_admin(store, request)
        url, recursive = body.get('url'), body.get('recursive', True)
        if not isinstance(url, str) or type(recursive) is not bool:
            raise HTTPException(422, '请输入文件夹链接，并选择是否扫描子文件夹')
        return imports.start(user['id'], url.strip(), recursive)

    @app.get('/api/admin/books/import-folder/{job_id}')
    def folder_status(job_id: str, request: Request):
        return imports.state(require_admin(store, request)['id'], job_id)

    @app.post('/api/admin/books/import-folder/{job_id}/stop')
    def stop_folder(job_id: str, request: Request):
        return imports.state(require_admin(store, request)['id'], job_id, stop=True)
