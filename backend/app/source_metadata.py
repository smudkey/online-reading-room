"""Publisher-provided descriptions embedded in PDF and EPUB files."""
import zipfile
from xml.etree import ElementTree

from bs4 import BeautifulSoup
from pypdf import PdfReader


def _plain(description):
    if not description:
        return ''
    raw = str(description).strip()[:32000]
    if '<' in raw and '>' in raw:
        markup = BeautifulSoup(raw, 'html.parser')
        for node in markup.find_all(['script', 'style']):
            node.decompose()
        raw = markup.get_text(' ', strip=True)
    return ' '.join(raw.split())[:4000]


def pdf_description(reader, info):
    description = _plain(info.get('/Description'))
    if description:
        return description
    try:
        xmp = reader.xmp_metadata
        values = xmp.dc_description if xmp else {}
        description = _plain(values.get('x-default') or next(iter(values.values()), ''))
    except Exception:
        description = ''  # XMP is optional, and malformed metadata must not block import.
    if description:
        return description
    subject = _plain(info.get('/Subject'))
    return subject if len(subject) >= 40 else ''


def epub_description(package):
    metadata = next((node for node in package if node.tag.rsplit('}', 1)[-1] == 'metadata'), ())
    return next((value for node in metadata if node.tag.rsplit('}', 1)[-1] == 'description'
                 and (value := _plain(' '.join(node.itertext())))), '')


def source_description(path, fmt):
    if fmt == 'pdf':
        with path.open('rb') as stream:
            reader = PdfReader(stream)
            if reader.is_encrypted and not reader.decrypt(''):
                return ''
            return pdf_description(reader, reader.metadata or {})
    if fmt == 'epub':
        with zipfile.ZipFile(path) as archive:
            def read_xml(name):
                with archive.open(name) as stream:
                    data = stream.read(2 * 1024 * 1024 + 1)
                if len(data) > 2 * 1024 * 1024:
                    raise ValueError('EPUB 图书资料超过大小限制')
                return ElementTree.fromstring(data)
            container = read_xml('META-INF/container.xml')
            name = next((node.get('full-path') for node in container.iter()
                         if node.tag.rsplit('}', 1)[-1] == 'rootfile'), None)
            if name:
                return epub_description(read_xml(name))
    return ''
