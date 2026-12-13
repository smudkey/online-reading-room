import io

import pytest
from PIL import Image
from pypdf import PdfReader, PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject, NumberObject

from test_web_catalog import imported, publish, site


def fixture_pdf(placement_cases=False):
    writer = PdfWriter()
    font = DictionaryObject({NameObject('/Type'): NameObject('/Font'),
                             NameObject('/Subtype'): NameObject('/Type1'), NameObject('/BaseFont'): NameObject('/Helvetica')})
    cases = (
        b'BT /F1 12 Tf 35 405 Td (Opening line in the left column.) Tj ET\n'
        b'BT /F1 12 Tf 230 425 Td (This line belongs to the right.) Tj ET\n'
        b'BT /F1 12 Tf 35 15 Td (Page 1 of 5) Tj ET',
        b'BT /F1 12 Tf 35 425 Td (The same nearby line appears twice.) Tj ET\n'
        b'BT /F1 12 Tf 35 405 Td (The same nearby line appears twice.) Tj ET',
        b'BT /F1 12 Tf 230 405 Td (Only the adjacent column has prose.) Tj ET',
        b'BT /F1 12 Tf 35 405 Td (Text above both images.) Tj ET\n'
        b'q 160 0 0 130 30 208 cm /Im1 Do Q',
        b'BT /F1 12 Tf 35 405 Td (Text, with punctuation changed.) Tj ET',
    ) if placement_cases else ()
    for section in range(len(cases) if cases else 3):
        page = writer.add_blank_page(420, 600)
        resource = DictionaryObject({NameObject('/Font'): DictionaryObject({NameObject('/F1'): writer._add_object(font)})})
        if section == 1 and not cases:
            figure = b'0.1 0.4 0.3 rg 70 290 130 95 re f 225 290 100 140 re f'
        else:
            image = DecodedStreamObject()
            image.set_data(bytes([35, 122, 88]) * 100 * 60)
            for key, value in {'/Type': NameObject('/XObject'), '/Subtype': NameObject('/Image'),
                               '/Width': NumberObject(100), '/Height': NumberObject(60),
                               '/ColorSpace': NameObject('/DeviceRGB'), '/BitsPerComponent': NumberObject(8)}.items():
                image[NameObject(key)] = value
            resource[NameObject('/XObject')] = DictionaryObject({NameObject('/Im1'): writer._add_object(image)})
            figure = b'q 160 0 0 130 30 260 cm /Im1 Do Q' if cases else b'q 255 0 0 150 70 280 cm /Im1 Do Q'
            if cases and section == 3:
                figure = b'q 160 0 0 46 30 344 cm /Im1 Do Q'
        page[NameObject('/Resources')] = resource
        content = DecodedStreamObject()
        label = (b'Figure ' + str(section + 1).encode() + b'. Stable caption'
                 if section != 2 else b'The nearby body follows this image.')
        content.set_data(figure + b'\n' + cases[section] if cases else
                         b'BT /F1 14 Tf 50 530 Td (Opening paragraph keeps its original anchor.) Tj ET\n' +
                         figure + b'\nBT /F1 12 Tf 73 260 Td (' + label +
                         b') Tj ET\nBT /F1 14 Tf 50 180 Td (Following body text.) Tj ET')
        page[NameObject('/Contents')] = writer._add_object(content)
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def test_figure_index_and_crops_are_limited_to_authorized_pdf_pages(site):
    _, admin, reader = site
    book = imported(admin, 'with-figures.pdf', fixture_pdf())
    vid = book['versions'][0]['id']
    url = f'/api/versions/{vid}/figures'
    assert reader.get(url).status_code == 404
    publish(admin, book)
    reply = reader.get(url)
    assert reply.status_code == 200, reply.text
    figures = reply.json()['figures']
    assert [(f['section'], f['kind'], f['paragraph']) for f in figures] == [(0, 'image', 1), (1, 'diagram', 1)]
    assert [f['placement'] for f in figures] == ['before', 'before']
    for figure in figures:
        image = reader.get(f"{url}/{figure['section']}/{figure['number']}")
        assert image.status_code == 200, image.text if image.status_code != 200 else ''
        assert image.headers['content-type'].startswith('image/png')
        assert image.headers['cache-control'] == 'no-store'
        with Image.open(io.BytesIO(image.content)) as crop:
            assert crop.width > 140 and crop.height > 100
            assert crop.width / crop.height == pytest.approx(figure['width'] / figure['height'], rel=.03)
    assert reader.get(url+'/2/0').status_code == 404
    assert reader.get(url+'/0/100').status_code == 404
    assert [(f['section'], f['paragraph']) for f in admin.get(url).json()['figures']] == [(0, 1), (1, 1), (2, 1)]
    publish(admin, book, published=False)
    assert reader.get(url+'/0/0').status_code == 404


def test_figures_anchor_after_same_column_text_and_do_not_cross_other_figures(site):
    app, admin, reader = site
    book = imported(admin, 'with-page-bottom-figures.pdf', fixture_pdf(placement_cases=True))
    vid = book['versions'][0]['id']
    # Simulate different punctuation in the stored text without changing the PDF.
    with app.state.store.db() as db:
        db.execute("""UPDATE pages SET text=replace(text, 'Text, with', 'Text with')
                      WHERE version_id=? AND n=4""", (vid,))
    publish(admin, book)
    url = f'/api/versions/{vid}/figures'
    figures = admin.get(url).json()['figures']
    paragraphs = admin.get(f'/api/versions/{vid}/content').json()['sections']
    lines = list(filter(None, paragraphs[0]['text'].split('\n')))
    line = lines.index('Opening line in the left column.')
    assert 'This line belongs to the right.' in lines
    assert [(f['section'], f['number'], f['paragraph'], f['placement']) for f in figures] == [
        (0, 0, line, 'after'), (1, 0, None, None), (2, 0, None, None),
        (3, 0, 0, 'after'), (3, 1, None, None), (4, 0, 0, 'after'),
    ]
    assert reader.get(url).json()['figures'] == figures[:2]
    assert reader.get(url+'/4/0').status_code == 404


def test_white_pdf_crop_does_not_reserve_space_or_renumber_next_figure(site):
    _, admin, reader = site
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(fixture_pdf())))

    def add_image(page, name, pixels):
        image = DecodedStreamObject()
        image.set_data(pixels)
        image.update({NameObject(key): value for key, value in {
            '/Type': NameObject('/XObject'), '/Subtype': NameObject('/Image'),
            '/Width': NumberObject(100), '/Height': NumberObject(60),
            '/ColorSpace': NameObject('/DeviceRGB'), '/BitsPerComponent': NumberObject(8),
        }.items()})
        page['/Resources']['/XObject'][NameObject(name)] = writer._add_object(image)
        content = DecodedStreamObject()
        content.set_data(page.get_contents().get_data() + b'\nq 255 0 0 60 70 452 cm ' + name.encode() + b' Do Q')
        page.replace_contents(content)

    add_image(writer.pages[0], '/Blank', b'\xff'*(100*60*3))
    # A thin, very light nonwhite rule is still a real graphical mark.
    faint = bytes([252])*300
    add_image(writer.pages[2], '/Faint', b'\xff'*(29*300) + faint + b'\xff'*(30*300))
    raw = io.BytesIO()
    writer.write(raw)
    book = imported(admin, 'with-empty-crop.pdf', raw.getvalue())
    publish(admin, book)
    url = f"/api/versions/{book['versions'][0]['id']}/figures"
    result = reader.get(url).raise_for_status().json()['figures']
    assert [(f['section'], f['number']) for f in result] == [(0, 1), (1, 0)]
    assert reader.get(url+'/0/0').status_code == 404
    assert reader.get(url+'/0/1').headers['content-type'] == 'image/png'
    full = admin.get(url).raise_for_status().json()['figures']
    assert [(f['section'], f['number']) for f in full][-2:] == [(2, 0), (2, 1)]
