"""Bounded public HTTP requests for the administrator's import forms."""
from contextlib import contextmanager
from email.message import EmailMessage
from http.client import HTTPConnection, HTTPException as HTTPClientError
import ipaddress
import re
import socket
import ssl
import time
from urllib.parse import quote, unquote, urljoin, urlsplit


MAX_BYTES = 100 * 1024 * 1024
MAX_URL = 4096
DEADLINE = 45
IO_TIMEOUT = 7
REDIRECTS = {301, 302, 303, 307, 308}
PUBLIC_V6 = ipaddress.IPv6Network('2000::/3')


class DownloadError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def parse_address(url):
    try:
        if not url or len(url) > MAX_URL or re.search(r'[\x00-\x20\x7f\\]', url):
            raise ValueError
        parts = urlsplit(url)
        host = (parts.hostname or '').encode('idna').decode('ascii').rstrip('.')
        port = {'http': 80, 'https': 443}.get(parts.scheme)
        if (not host or not port or parts.port not in (port, None) or parts.username is not None
                or parts.password is not None or not re.fullmatch(r'[A-Za-z0-9.:-]+', host)):
            raise ValueError
    except (ValueError, UnicodeError) as exc:
        raise DownloadError(422, '请输入有效的公网 HTTP 或 HTTPS 图书直链（不含用户名或密码）') from exc
    return parts, host, port


def public_endpoints(host, port):
    try:
        entries = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM, proto=socket.IPPROTO_TCP)
    except OSError as exc:
        raise DownloadError(502, '无法解析下载地址，请检查网址后重试') from exc
    result = []
    for family, socktype, proto, _, sockaddr in entries:
        ip = ipaddress.ip_address(sockaddr[0])
        is_public = ip.is_global and not ip.is_multicast and not ip.is_reserved
        if ip.version == 6:
            is_public = is_public and ip in PUBLIC_V6 and not ip.sixtofour
        if not is_public:
            raise DownloadError(422, '仅允许公网下载地址，不能导入内网或本机链接')
        endpoint = (family, socktype, proto, sockaddr)
        if endpoint not in result:
            result.append(endpoint)
    if not result:
        raise DownloadError(502, '下载地址没有可用的网络记录')
    return result[:8]


def _time_left(deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise DownloadError(504, '下载超时，请重试或改用本地文件上传')
    return min(IO_TIMEOUT, remaining)


def _open(parts, host, port, deadline):
    context = ssl.create_default_context() if parts.scheme == 'https' else None
    target = quote(parts.path or '/', safe="/%:@!$&'()*+,;=-._~")
    if parts.query:
        target += '?' + quote(parts.query, safe="/%?:@!$&'()*+,;=-._~")
    for family, socktype, proto, sockaddr in public_endpoints(host, port):
        connection = HTTPConnection(host, port, timeout=_time_left(deadline))
        sock = socket.socket(family, socktype, proto)
        try:
            sock.settimeout(_time_left(deadline))
            # Connect to the checked numeric address; do not resolve the host a
            # second time. The original host still drives Host and TLS validation.
            sock.connect(sockaddr)
            if context:
                sock = context.wrap_socket(sock, server_hostname=host)
            connection.sock = sock
            connection.request('GET', target, headers={
                'Accept-Encoding': 'identity', 'Connection': 'close', 'User-Agent': 'NASReader/1.0',
            })
            return connection, connection.getresponse()
        except DownloadError:
            sock.close()
            connection.close()
            raise
        except (OSError, HTTPClientError):
            sock.close()
            connection.close()
    raise DownloadError(502, '无法连接下载站点，请确认链接仍可访问')


def _filename(response, parts):
    message = EmailMessage()
    try:
        if value := response.getheader('Content-Disposition'):
            message['Content-Disposition'] = value
    except ValueError:
        pass
    name = message.get_filename() or unquote(parts.path.rsplit('/', 1)[-1]) or '未命名图书'
    return name.replace('\\', '/').rsplit('/', 1)[-1].strip()[:300]


@contextmanager
def remote_response(url, *, guard=None, timeout=DEADLINE):
    deadline = time.monotonic() + timeout
    for hop in range(5):
        parts, host, port = parse_address(url)
        if guard:
            guard(parts, host)
        connection, response = _open(parts, host, port, deadline)
        try:
            if response.status in REDIRECTS:
                location = response.getheader('Location')
                if not location or hop == 4:
                    raise DownloadError(422, '下载链接跳转太多或目标地址无效')
                url = urljoin(url, location)
                next_parts, _, _ = parse_address(url)
                if parts.scheme == 'https' and next_parts.scheme != 'https':
                    raise DownloadError(422, '不允许从 HTTPS 跳转到不加密的下载地址')
                continue
            if response.status != 200:
                raise DownloadError(502, '来源网站未提供完整的文件，请检查链接是否已过期或需要登录')
            mime = (response.getheader('Content-Type') or '').partition(';')[0].strip().lower()
            if (response.getheader('Content-Encoding') or 'identity').lower().strip() != 'identity':
                raise DownloadError(422, '来源网站使用了不支持的传输编码，请改用本地文件上传')
            yield response, mime, deadline, parts, url
            return
        except (OSError, HTTPClientError) as exc:
            raise DownloadError(502, '下载未完成，请重试或改用本地文件上传') from exc
        finally:
            response.close()
            connection.close()
    raise DownloadError(422, '下载链接跳转太多')


def bounded_chunks(response, deadline, limit, too_large):
    length = response.getheader('Content-Length')
    if length and (not length.isascii() or not length.isdecimal() or len(length) > 10 or int(length) > limit):
        raise DownloadError(413, too_large)
    size = 0
    while True:
        _time_left(deadline)
        chunk = response.read1(min(256 * 1024, limit - size + 1))
        if not chunk:
            break
        size += len(chunk)
        if size > limit:
            raise DownloadError(413, too_large)
        yield chunk
    if not size or (length and size != int(length)):
        raise DownloadError(502, '下载内容为空或传输不完整，请检查链接后重试')


def download_book(url, destination, *, guard=None, byte_limit=None):
    limit = min(MAX_BYTES, byte_limit) if byte_limit is not None else MAX_BYTES
    too_large = '文件超过本批剩余容量' if limit < MAX_BYTES else '链接导入的单本图书不能超过 100 MB'
    with remote_response(url, guard=guard) as (response, mime, deadline, parts, _):
        if mime in ('text/html', 'application/xhtml+xml', 'application/json'):
            raise DownloadError(422, '这个链接返回的是网页或接口，请复制图书文件的下载直链')
        with destination.open('xb') as output:
            for chunk in bounded_chunks(response, deadline, limit, too_large):
                output.write(chunk)
        return _filename(response, parts), mime
