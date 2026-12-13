"""Crawlable HTML for the same public catalogue the reader shows."""
import json
import re
from html import escape
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET

from fastapi import HTTPException, Request
from fastapi.responses import HTMLResponse, Response

from .web_public import PUBLIC_BOOK_VISIBLE, _published_books

SITE = '在线阅览室'
PUBLIC_PAGES = {
    '/': (SITE, '浏览在线阅览室的中文原创短读与数字馆藏，按主题、作者和格式找书，在线阅读 PDF、EPUB、TXT 和 Markdown。'),
    '/catalogue': ('找书 · 在线图书目录', '按书名、作者、主题和格式浏览在线阅览室的公开馆藏，查阅简介、免费与 VIP 标记及可用版本。'),
    '/help': ('在线阅读帮助', '了解如何查找图书、打开 PDF 和 EPUB、试读 VIP 图书，以及管理收藏和阅读记录。'),
}
BOOK_ID = re.compile(r'[a-zA-Z0-9_-]{1,128}')


def site_origin(value):
    try:
        parsed = urlsplit(value.strip())
        if (parsed.scheme == 'https' and parsed.hostname and not parsed.username
                and not parsed.password and parsed.path in ('', '/')
                and not parsed.query and not parsed.fragment):
            return f'https://{parsed.netloc}'
    except ValueError:
        pass
    return ''


def meta(name, value, attr='name'):
    return f'<meta {attr}="{name}" content="{escape(value)}">'


def book_path(bid):
    return f'/book/{bid}'


def book_list(store):
    where = 'WHERE ' + PUBLIC_BOOK_VISIBLE
    return store.rows('SELECT id,title,author FROM books ' + where + ' ORDER BY created DESC,id LIMIT 24')


def render_shell(template, *, title, heading, description, body='', origin='', path='',
                 image='/icon-512.png', schema=None, indexable=True, status=200):
    page_title = title if title == SITE else f'{title} | {SITE}'
    head = [f'<title>{escape(page_title)}</title>', meta('description', description)]
    if not indexable or not origin:
        head.append(meta('robots', 'noindex, follow'))
    if origin and path:
        url = origin + path
        head.extend([
            f'<link rel="canonical" href="{escape(url)}">',
            meta('og:site_name', SITE, 'property'),
            meta('og:type', 'book' if schema and schema['@type'] == 'Book' else 'website', 'property'),
            meta('og:title', page_title, 'property'),
            meta('og:description', description, 'property'),
            meta('og:url', url, 'property'),
            meta('og:image', origin + image, 'property'),
            meta('og:locale', 'zh_CN', 'property'),
            meta('twitter:card', 'summary'),
        ])
        if schema:
            data = json.dumps({'@context': 'https://schema.org', 'url': url, 'inLanguage': 'zh-CN',
                               **schema}, ensure_ascii=False).replace('<', '\\u003c')
            head.append(f'<script type="application/ld+json">{data}</script>')
    html = template.replace('<title>在线阅览室</title>', '\n'.join(head), 1)
    if heading:
        main = ('<main class="rr-wrap" id="main-content"><nav aria-label="公开页面">'
                '<a href="/">在线阅览室</a> · <a href="/catalogue">找书</a> · '
                '<a href="/help">阅读帮助</a></nav>'
                f'<h1>{escape(heading)}</h1><p>{escape(description)}</p>{body}</main>')
        html = html.replace('<div id="root"></div>', f'<div id="root">{main}</div>', 1)
    headers = {'X-Robots-Tag': 'noindex, follow'} if not indexable or not origin else {}
    return HTMLResponse(html, status_code=status, headers=headers)


def install_seo_routes(app, store, template, base_url):
    origin = site_origin(base_url)

    @app.api_route('/robots.txt', methods=['GET', 'HEAD'], include_in_schema=False)
    def robots():
        rules = ['User-agent: *']
        if origin:
            rules += ['Allow: /api/public/books/*/cover$', 'Disallow: /api/', f'Sitemap: {origin}/sitemap.xml']
        else:
            rules.append('Disallow: /')
        return Response('\n'.join(rules) + '\n', media_type='text/plain')

    @app.api_route('/sitemap.xml', methods=['GET', 'HEAD'], include_in_schema=False)
    def sitemap():
        if not origin:
            return Response(status_code=404)
        root = ET.Element('urlset', xmlns='http://www.sitemaps.org/schemas/sitemap/0.9')
        paths = list(PUBLIC_PAGES)
        sql = 'SELECT id FROM books WHERE ' + PUBLIC_BOOK_VISIBLE + ' ORDER BY id LIMIT 49997'
        paths.extend(book_path(row['id']) for row in store.rows(sql) if BOOK_ID.fullmatch(row['id']))
        for path in paths:
            ET.SubElement(ET.SubElement(root, 'url'), 'loc').text = origin + path
        return Response(ET.tostring(root, encoding='utf-8', xml_declaration=True), media_type='application/xml')

    @app.api_route('/', methods=['GET', 'HEAD'], include_in_schema=False)
    @app.api_route('/catalogue', methods=['GET', 'HEAD'], include_in_schema=False)
    @app.api_route('/help', methods=['GET', 'HEAD'], include_in_schema=False)
    def page(request: Request):
        path = request.scope['path']
        title, description = PUBLIC_PAGES[path]
        if path == '/help':
            body = ('<h2>如何开始阅读？</h2><p>打开书籍详情，选择版本并登录。免费书可读全文，普通读者可试读 VIP 图书。</p>'
                    '<h2>支持哪些格式？</h2><p>支持 PDF、EPUB、TXT 和 Markdown；试读范围以图书详情为准。</p>'
                    '<h2>如何继续阅读？</h2><p>登录后在“我的阅读”查看书单、最近阅读、收藏与已读。</p>')
        else:
            links = ''.join(f'<li><a href="{book_path(row["id"])}">{escape(row["title"])}</a>'
                            f' · {escape(row["author"] or "作者待补充")}</li>'
                            for row in book_list(store) if BOOK_ID.fullmatch(row['id']))
            body = f'<h2>近期入库</h2><ul>{links}</ul>' if links else '<p>暂无已发布图书。</p>'
        schema = {'@type': {'/': 'WebSite', '/catalogue': 'CollectionPage', '/help': 'WebPage'}[path],
                  'name': title, 'description': description}
        return render_shell(template, title=title, heading=title, description=description,
                            body=body, origin=origin, path=path, schema=schema)

    @app.api_route('/book/{bid}', methods=['GET', 'HEAD'], include_in_schema=False)
    def book_page(bid: str):
        if BOOK_ID.fullmatch(bid) and store.one(
                'SELECT 1 FROM books WHERE id=? AND ' + PUBLIC_BOOK_VISIBLE, (bid,)):
            try:
                book = _published_books(store, bid)[0]
            except HTTPException as exc:
                if exc.status_code != 404:
                    raise
            else:
                title = book['title']
                desc = book['description'] or f'查看《{title}》的书目信息、电子书格式和在线阅读方式。'
                description = ' '.join(desc.split())[:180]
                cover = f'/api/public/books/{bid}/cover' if book['cover'].get('state') != 'missing' else ''
                formats = '、'.join(sorted({version['format'].upper() for version in book['versions']
                                            if version['available']}))
                body = f'<dl><dt>作者</dt><dd>{escape(book["author"] or "作者待补充")}</dd>'
                if formats:
                    body += f'<dt>可读格式</dt><dd>{escape(formats)}</dd>'
                mode = '登录后可阅读' if book['access']['mode'] == 'free' else '登录后可试读，VIP 可阅读完整内容'
                body += f'<dt>阅读权限</dt><dd>{mode}</dd></dl>'
                if cover:
                    body += f'<img src="{cover}" alt="{escape(title)}封面" width="160" loading="lazy">'
                if desc != description:
                    body += f'<h2>图书简介</h2><p>{escape(desc)}</p>'
                body += f'<p><a href="/#/login?next=%2Fbook%2F{bid}">登录后阅读</a></p>'
                schema = {'@type': 'Book', 'name': title, 'description': description,
                          'bookFormat': 'https://schema.org/EBook'}
                if cover and origin:
                    schema['image'] = origin + cover
                if book['isbn']:
                    schema['isbn'] = book['isbn']
                return render_shell(template, title=title, heading=title, description=description, body=body,
                                    origin=origin, path=book_path(bid), image=cover or '/icon-512.png', schema=schema)
        return render_shell(template, title='图书暂不可用', heading='图书暂不可用',
                            description='图书不存在、尚未发布或已下架。', indexable=False, status=404)
