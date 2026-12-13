import io
import socket
import zipfile

from PIL import Image
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject
import pytest

from test_web_catalog import site, publish


URL = 'https://books.example.org/book?download=private-test-value'


def sample_epub():
    cover = io.BytesIO()
    Image.new('RGB', (40, 60), '#163b2e').save(cover, format='PNG')
    output = io.BytesIO()
    with zipfile.ZipFile(output, 'w') as archive:
        archive.writestr('mimetype', 'application/epub+zip')
        archive.writestr('META-INF/container.xml', '<container><rootfiles><rootfile full-path="Book/content.opf"/></rootfiles></container>')
        archive.writestr('Book/content.opf', '''<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/">
            <metadata><dc:title>河岸的书</dc:title><dc:creator>陈江</dc:creator><dc:publisher>书岸社</dc:publisher>
            <dc:date>2024-01-11</dc:date><dc:identifier>9780306406157</dc:identifier>
            <dc:description>&lt;p&gt;一本记录河岸景物的书。&lt;/p&gt;</dc:description></metadata>
            <manifest><item id="cover" href="cover.png" properties="cover-image"/><item id="body" href="body.xhtml"/></manifest>
            <spine><itemref idref="body"/></spine></package>''')
        archive.writestr('Book/body.xhtml', '<html><body><h1>第一节</h1><p>沿着水面看见远山。</p></body></html>')
        archive.writestr('Book/cover.png', cover.getvalue())
    return output.getvalue()


def stub_download(monkeypatch, content, filename='download.epub', mime='application/epub+zip'):
    from app import link_import
    def download(url, target):
        assert url == URL
        target.write_bytes(content)
        return filename, mime
    monkeypatch.setattr(link_import, 'download_book', download)


def test_link_import_creates_private_draft_and_preserves_existing_book(site, monkeypatch):
    app, admin, reader = site
    stub_download(monkeypatch, sample_epub())
    route = '/api/admin/books/import-link'
    assert reader.post(route, json={'url': URL}).status_code == 403
    response = admin.post(route, json={'url': URL})
    assert response.status_code == 200, response.text
    book = response.json()
    assert (book['title'], book['author'], book['publisher'], book['year'], book['isbn']) == ('河岸的书', '陈江', '书岸社', 2024, '9780306406157')
    assert book['cover']['state'] == 'ready' and book['cover']['source'] == 'epub'
    assert book['description'] == '一本记录河岸景物的书。'
    assert admin.get(f"/api/books/{book['id']}/cover").content.startswith(b'\xff\xd8')
    assert book['duplicate'] is False
    assert book['access']['published'] is False and book['access']['mode'] == 'vip'
    assert reader.get(f"/api/public/books/{book['id']}").status_code == 404
    assert reader.get(f"/api/public/books/{book['id']}/cover").status_code == 404
    publish(admin, book, access_mode='free')
    admin.patch(f"/api/books/{book['id']}", json={'title': '已校对书名'}).raise_for_status()
    again = admin.post(route, json={'url': URL}).json()
    assert again['duplicate'] is True and again['id'] == book['id']
    assert again['title'] == '已校对书名' and again['access']['published'] is True
    assert len(list((app.state.store.root / 'uploads').iterdir())) == 1
    assert 'private-test-value' not in str(app.state.store.rows('SELECT details FROM web_audit'))


def test_pdf_without_extension_extracts_metadata_and_cover(site, monkeypatch):
    _, admin, _ = site
    pdf = PdfWriter()
    pdf.add_blank_page(220, 320)
    cover = pdf.add_blank_page(220, 320)
    paint = DecodedStreamObject()
    paint.set_data(b'0 0 1 rg 0 0 220 320 re f\n')
    cover.replace_contents(paint)
    pdf.add_metadata({'/Title': '窗边手记', '/Author': '方言', '/Publisher': '窗格书房'})
    data = io.BytesIO()
    pdf.write(data)
    stub_download(monkeypatch, data.getvalue(), 'download', 'application/octet-stream')
    response = admin.post('/api/admin/books/import-link', json={'url': URL})
    assert response.status_code == 200, response.text
    book = response.json()
    assert (book['title'], book['author'], book['publisher'], book['format']) == ('窗边手记', '方言', '窗格书房', 'pdf')
    assert book['cover']['source'] == 'pdf' and book['cover']['state'] == 'ready'


def test_link_import_rejects_html_or_invalid_files_without_draft(site, monkeypatch):
    app, admin, _ = site
    for data, name, mime in [
        (b'<!doctype html><html>Download landing page</html>', 'download.txt', 'text/plain'),
        (b'%PDF-1.7\ntruncated', 'bad.pdf', 'application/pdf'),
    ]:
        stub_download(monkeypatch, data, name, mime)
        response = admin.post('/api/admin/books/import-link', json={'url': URL})
        assert response.status_code == 422, response.text
    assert admin.get('/api/admin/books').json() == []
    assert not list((app.state.store.root / 'uploads').iterdir())


def test_link_import_keeps_missing_text_metadata_blank(site, monkeypatch):
    _, admin, _ = site
    stub_download(monkeypatch, '这里是正文。'.encode(), '林中对话.txt', 'text/plain')
    response = admin.post('/api/admin/books/import-link', json={'url': URL})
    assert response.status_code == 200, response.text
    book = response.json()
    assert book['title'] == '林中对话' and book['author'] == '' and book['publisher'] == ''
    assert book['cover']['state'] == 'missing'


def test_link_import_validates_input_before_a_connection(site):
    _, admin, _ = site
    for url in ('file:///books/sample.pdf', 'https://books.example.org:7000/book.pdf',
                'https://user@books.example.org/book.pdf', 'https://localhost/book.pdf'):
        response = admin.post('/api/admin/books/import-link', json={'url': url})
        assert response.status_code == 422, response.text


def test_download_does_not_use_a_mixed_public_and_nonpublic_dns_answer(monkeypatch):
    from app.book_download import DownloadError, public_endpoints

    def endpoint(ip):
        return (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, '', (ip, 443))
    monkeypatch.setattr(socket, 'getaddrinfo', lambda *_args, **_kwargs: [endpoint('1.1.1.1'), endpoint('192.0.2.1')])
    with pytest.raises(DownloadError, match='仅允许公网'):
        public_endpoints('books.example.org', 443)
    monkeypatch.setattr(socket, 'getaddrinfo', lambda *_args, **_kwargs: [endpoint('1.1.1.1')])
    assert public_endpoints('books.example.org', 443) == [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, ('1.1.1.1', 443))]


def test_download_bounded_without_content_length(tmp_path, monkeypatch):
    from app import book_download as downloader

    class Response(io.BytesIO):
        status = 200
        def getheader(self, name):
            return {'Content-Type': 'application/pdf'}.get(name)
    response = Response(b'123456789')
    monkeypatch.setattr(downloader, 'MAX_BYTES', 8)
    monkeypatch.setattr(downloader, '_open', lambda *_args: (io.BytesIO(), response))
    with pytest.raises(downloader.DownloadError) as err:
        downloader.download_book(URL, tmp_path / 'download.part')
    assert err.value.status == 413
    assert response.closed
