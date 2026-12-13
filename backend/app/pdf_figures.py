"""Conservative PDF figure indexing and lossless original-page crops."""
from dataclasses import dataclass
from contextlib import closing
from functools import lru_cache
import io
from itertools import islice
import re
from typing import Literal
import unicodedata

import pypdfium2 as pdfium
from pypdfium2 import raw as pdf
from .pdf_runtime import PDFIUM_LOCK

MAX_PAGES = 800
_FIGURE_PREVIEW_SIDE = 160
_CAPTION = re.compile(r'^(?:(?:figure|fig\.|table)\s+\d+(?:[.-]\d+)*\s*[:.\-–—]|[图圖表]\s*[0-9０-９]+(?:[.\-－][0-9０-９]+)*(?:\s+|[:：.、]))', re.I)
_PAGE_LABEL = re.compile(r'^(?:[\-–—]?\d+[\-–—]?|第\d+[页頁].*|pages?(?:\d+|[ivxlcdm]+)(?:of\d+|/\d+)?)[.。]?$', re.I)


@dataclass(frozen=True)
class Figure:
    section: int
    number: int
    paragraph: int | None
    kind: str
    box: tuple
    placement: Literal['before', 'after'] | None

    def metadata(self):
        l, b, r, t = self.box
        return {'section': self.section, 'number': self.number, 'paragraph': self.paragraph,
                'placement': self.placement, 'kind': self.kind, 'width': round(r - l, 2), 'height': round(t - b, 2)}


def _area(box):
    l, b, r, t = box
    return max(0, r - l) * max(0, t - b)


def _merge(boxes):
    return (min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes))


def _overlap(a, b):
    return _area((max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])))


def _caption_boxes(page, captions):
    if not captions:
        return []
    positions = []
    text = page.get_textpage()
    try:
        for paragraph, caption, prefix in captions:
            for query in (caption, prefix):
                search = text.search(query)
                try:
                    hit = search.get_next()
                    if not hit or search.get_next():
                        continue
                    start, length = hit
                    box = _merge([text.get_charbox(i) for i in range(start, start + length)])
                    if _area(box):
                        positions.append((paragraph, box))
                        break
                finally:
                    search.close()
    finally:
        text.close()
    return positions


def _same_column(figure, caption, width):
    return figure[0] - width * .12 <= caption[0] <= figure[2] + width * .08


def _normalized(text):
    return ''.join(unicodedata.normalize('NFKC', text).split()).casefold()


def _nearby_paragraph(text_page, box, page_box, lines):
    l, b, r, _ = page_box
    x0, y0, x1, _ = box
    if not lines or y0 - b < 8:
        return None
    region = text_page.get_text_bounded(left=max(l, x0-24), right=min(r, x1+24),
                                        bottom=max(b, y0-58), top=y0-2)
    for physical_line in region.splitlines()[:3]:
        value = _normalized(physical_line)
        if len(value) < 8 or value.startswith(('第', 'page')) and value[-1:] in '页頁0123456789':
            continue
        candidates = [i for i, line in lines if value == line or value in line]
        if len(candidates) == 1:
            return candidates[0]
    return None


def _horizontal_share(a, b):
    width = min(a[2]-a[0], b[2]-b[0])
    return max(0, min(a[2], b[2])-max(a[0], b[0])) / width if width > 0 else 0


def _without_punctuation(value):
    return ''.join(char for char in value if not unicodedata.category(char).startswith('P'))


def _paragraph_above(text_page, box, page_box, lines, images):
    """Match the closest same-column text, or leave the image at the page end."""
    l, b, r, t = page_box
    width, height = r-l, t-b
    edge = box[3]
    top = min(edge+75, t-height*.04)
    for other in images:
        if other != box and other[1] >= edge and _horizontal_share(box, other) >= .5:
            top = min(top, other[1])  # Do not reach across another image.
    if top-edge < 5:
        return None

    physical = text_page.get_text_bounded(left=l, right=r, bottom=edge+1, top=top)
    nearby = []
    physical_lines = physical.splitlines()
    if len(physical_lines) > 48:
        return None  # Dense or fragmented layout; keep the page fallback.
    for line in dict.fromkeys(physical_lines):
        line = line.strip()
        if len(line) > 400:
            continue
        value = _normalized(line)
        if sum(char.isalnum() for char in value) < 8 or _PAGE_LABEL.fullmatch(value):
            continue
        with closing(text_page.search(line)) as search:
            hits = list(islice(iter(search.get_next, None), 5))
            for start, count in hits:
                x0, y0, x1, y1 = _merge([text_page.get_charbox(i) for i in range(start, start+count)])
                if edge-1 <= y0 <= top and y1 <= top+2:
                    nearby.append(((max(l,x0), y0, min(r,x1), y1), value, len(hits) > 1, bool(_CAPTION.match(line))))
    if not nearby:
        return None

    centered = abs(box[0]+box[2]-l-r) <= width*.12

    def in_column(bounds):
        if _horizontal_share(box, bounds) >= .5:
            return True
        # A short last line may end left of a centered image. Require a
        # preceding, aligned line that actually spans the image's column.
        return centered and _horizontal_share(box, bounds) > 0 and any(
            4 <= other[1]-bounds[1] <= 34 and abs(other[0]-bounds[0]) <= min(32, width*.06)
            and _horizontal_share(other, bounds) >= .75 and _horizontal_share(box, other) >= .5
            for other, _, _, caption in nearby if not caption
        )

    aligned = sorted((item for item in nearby if in_column(item[0])), key=lambda item: item[0][1])
    if not aligned:
        return None
    closest, value, repeated, caption = aligned[0]
    if repeated or caption or any(other[1]-closest[1] < 8 and _horizontal_share(other, closest) < .25
                                  for other, _, _, _ in aligned[1:]):
        return None  # Competing columns or a caption that may belong to another item.

    candidates = [i for i, line in lines if value in line]
    if not candidates:
        simplified = _without_punctuation(value)
        if sum(char.isalpha() for char in simplified) >= 12:
            candidates = [i for i, line in lines if simplified in _without_punctuation(line)]
    return candidates[0] if len(candidates) == 1 else None


def _figures_on_page(page, section, captions, lines=()):
    # Rotated, unusual, or near full-page scans keep the original-page fallback.
    if page.get_rotation() != 0:
        return ()
    l, b, r, t = page.get_bbox()
    width, height = r - l, t - b
    if width <= 0 or height <= 0:
        return ()
    area = width * height
    images, paths = [], []
    for obj in islice(page.get_objects(filter=[pdf.FPDF_PAGEOBJ_IMAGE, pdf.FPDF_PAGEOBJ_PATH], max_depth=1), 1200):
        x0, y0, x1, y1 = obj.get_pos()
        box = (max(l, x0), max(b, y0), min(r, x1), min(t, y1))
        w, h = box[2]-box[0], box[3]-box[1]
        if obj.type == pdf.FPDF_PAGEOBJ_IMAGE:
            if w >= 48 and h >= 38 and .025 <= _area(box)/area < .72:
                images.append(box)
        elif w >= 8 and h >= 6 and _area(box)/area < .58:
            paths.append(box)
    if not images and len(paths) < 2:
        return ()
    positions = _caption_boxes(page, captions)
    matches = []
    image_text = page.get_textpage() if images and lines else None
    try:
        for box in images:
            anchors = [(box[1]-cap[3], paragraph) for paragraph, cap in positions
                       if 0 <= box[1]-cap[3] <= min(96, height*.14) and _same_column(box, cap, width)]
            if not any(_overlap(other, box) > .84 * min(_area(other), _area(box)) for other, _, _, _ in matches):
                paragraph = min(anchors)[1] if anchors else _nearby_paragraph(image_text, box, (l,b,r,t), lines) if image_text else None
                placement = 'before' if paragraph is not None else None
                if paragraph is None and image_text:
                    # Preserve the recognized image even if a PDF text query fails.
                    try:
                        paragraph = _paragraph_above(image_text, box, (l,b,r,t), lines, images)
                    except (ValueError, RuntimeError, pdfium.PdfiumError):
                        pass
                    if paragraph is not None:
                        placement = 'after'
                matches.append((box, paragraph, 'image', placement))
    finally:
        if image_text:
            image_text.close()
    for paragraph, caption in positions:
        if any(anchor == paragraph and placement == 'before' for _, anchor, _, placement in matches):
            continue
        nearby = [box for box in paths if 1 <= box[1]-caption[3] <= min(145, height*.25)
                  and box[3]-caption[3] < height*.56
                  and box[2] >= caption[0]-width*.08 and box[0] <= caption[0]+width*.75]
        if not 2 <= len(nearby) <= 120:
            continue
        box = _merge(nearby)
        if box[2]-box[0] >= 100 and box[3]-box[1] >= 48 and _same_column(box, caption, width) and not any(
                _overlap(other, box) > .22 * min(_area(other), _area(box)) for other, _, _, _ in matches):
            matches.append((box, paragraph, 'diagram', 'before'))
    matches.sort(key=lambda hit: (-hit[0][3], hit[0][0]))
    return tuple(Figure(section, index, paragraph, kind,
                        (max(l, box[0]-7), max(b, box[1]-7), min(r, box[2]+7), min(t, box[3]+7)), placement)
                 for index, (box, paragraph, kind, placement) in enumerate(matches[:6]))


def _page_text(store, vid, page_limit):
    with store.db() as db:
        for row in db.execute('SELECT n,text FROM pages WHERE version_id=? AND n<? ORDER BY n', (vid, page_limit)):
            found, lines = [], []
            for paragraph, line in enumerate(filter(None, (row['text'] or '').split('\n'))):
                line = line.strip()
                if 8 <= len(line) <= 400 and len(lines) < 120:
                    lines.append((paragraph, _normalized(line)))
                match = _CAPTION.match(line) if 5 <= len(line) <= 150 else None
                if match and len(found) < 8:
                    found.append((paragraph, line, match.group().strip()))
                if len(found) >= 8 and len(lines) >= 120:
                    break
            yield row['n'], (found, lines)


def _render_crop(page, figure, max_side):
    x0, y0, x1, y1 = figure.box
    l, b, r, t = page.get_bbox()
    scale = min(3, max_side / max(x1-x0, y1-y0))
    with closing(page.render(scale=scale, crop=(x0-l, y0-b, r-x1, t-y1), draw_annots=False)) as bitmap:
        with bitmap.to_pil() as pixels:
            return pixels.convert('RGB')  # Copy pixels before PDFium frees the bitmap.


def _has_visible_ink(page, figure):
    try:
        # Clear blank crops before pagination. Confirm at delivery resolution
        # so a line too fine for the thumbnail is never mistaken for empty.
        for size in (_FIGURE_PREVIEW_SIDE, 1500):
            with _render_crop(page, figure, size) as crop:
                if crop.getextrema() != ((255, 255), (255, 255), (255, 255)):
                    return True
        return False
    except (ValueError, RuntimeError, pdfium.PdfiumError):
        return True  # Leave the original-page fallback available if rendering fails.


@lru_cache(maxsize=24)
def _index(store, vid, path, stamp, page_limit):
    text = dict(_page_text(store, vid, page_limit))
    with closing(pdfium.PdfDocument(path)) as document:
        result = []
        for section in range(min(len(document), page_limit)):
            try:
                with closing(document[section]) as page:
                    # Preserve existing figure IDs even when an empty crop is skipped.
                    result.extend(figure for figure in _figures_on_page(page, section, *text.get(section, ((), ())))
                                  if _has_visible_ink(page, figure))
            except (ValueError, RuntimeError, pdfium.PdfiumError):
                continue  # A single unusual page must not break reading.
        return tuple(result)


def figure_index(store, version, path, page_limit):
    stat = path.stat()
    stamp = (version['hash'], version['text_pages'], stat.st_size, stat.st_mtime_ns)
    with PDFIUM_LOCK:
        return _index(store, version['id'], str(path), stamp, page_limit)


def render_figure(path, figure):
    with PDFIUM_LOCK, closing(pdfium.PdfDocument(str(path))) as document, closing(document[figure.section]) as page:
        image = _render_crop(page, figure, 1500)
    with image, io.BytesIO() as out:
        image.save(out, format='PNG')
        return out.getvalue()
