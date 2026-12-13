"""Book cover previews, separate from the source documents and reading text."""

import base64
from contextlib import closing
import hashlib
import io
import json
import math
import posixpath
import re
import threading
import time
import zipfile
from pathlib import Path
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree

from bs4 import BeautifulSoup
from fastapi import APIRouter, HTTPException, Request, Response
from PIL import Image, ImageOps
import pypdfium2 as pdfium
from starlette.concurrency import run_in_threadpool

from .library import VersionFileError, version_file
from .pdf_runtime import PDFIUM_LOCK

UPLOAD_LIMIT = 2 * 1024 * 1024
JPEG_LIMIT = 90 * 1024
MAX_SIDE = 560
BOOK_SOURCE_LIMIT = 400 * 1024 * 1024
EPUB_IMAGE_LIMIT = 12 * 1024 * 1024
XML_LIMIT = 2 * 1024 * 1024
IMAGE_PIXELS = 20_000_000
UPLOAD_FORMATS = ("JPEG", "PNG", "WEBP")
RETRY_DELAY = 6 * 60 * 60
CLAIM_TIME = 120
PDF_COVER_PAGES = 4
_EPUB_COVER_NAME = re.compile(r"(?:front[ _-]?)?cover(?:[ _-]?(?:image|img|page)|[ _-]?\d+)?|(?:书籍)?封面(?:图|页)?", re.I)
_PROMO_TEXT = ("扫码关注", "微信扫码", "扫描二维码", "关注公众号", "关注微信公众号", "添加微信",
               "电子书下载", "更多电子书", "followuson", "scantheqrcode")
_FRONT_MATTER = ("图书在版编目", "版权信息", "copyright©", "allrightsreserved", "tableofcontents")
_manual_render = threading.Lock()


class CoverError(ValueError):
    pass


def jpeg_preview(raw, formats=UPLOAD_FORMATS):
    """Decode a bounded raster input and write a compact JPEG without metadata."""
    try:
        with Image.open(io.BytesIO(raw), formats=formats) as source:
            if source.width * source.height > IMAGE_PIXELS:
                raise CoverError("封面图片像素过多")
            source.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
            oriented = ImageOps.exif_transpose(source)
            rgba = oriented.convert("RGBA")
            image = Image.new("RGB", rgba.size, "white")
            image.paste(rgba, mask=rgba.getchannel("A"))
    except (OSError, EOFError, SyntaxError, Image.DecompressionBombError) as exc:
        raise CoverError("无法读取封面图片") from exc
    for size in (MAX_SIDE, 448, 336, 240):
        image.thumbnail((size, size), Image.Resampling.LANCZOS)
        for quality in (87, 74, 62):
            output = io.BytesIO()
            image.save(output, "JPEG", quality=quality, optimize=True)
            if output.tell() <= JPEG_LIMIT:
                return output.getvalue()
    raise CoverError("无法在大小限制内生成封面")


def _member_name(base, href):
    target = urlsplit(href)
    if target.scheme or target.netloc or target.query:
        raise CoverError("EPUB 封面不在原书中")
    path = unquote(target.path)
    if not path or path.startswith("/") or "\\" in path or "\x00" in path:
        raise CoverError("EPUB 封面路径无效")
    name = posixpath.normpath(posixpath.join(posixpath.dirname(base), path))
    if name in (".", "..") or name.startswith("../"):
        raise CoverError("EPUB 封面路径超出原书")
    return name


def _member(archive, name, limit):
    info = archive.getinfo(name)
    if info.file_size > limit:
        raise CoverError("EPUB 封面内容过大")
    with archive.open(info) as source:
        data = source.read(limit + 1)
    if len(data) > limit:
        raise CoverError("EPUB 封面内容过大")
    return data


def _tags(root, name):
    return (node for node in root.iter() if node.tag.rsplit("}", 1)[-1] == name)


def _named_cover(item):
    href = unquote(item.get("href", "").split("#", 1)[0].split("?", 1)[0])
    return any(_EPUB_COVER_NAME.fullmatch(value) for value in (
        item.get("id", ""), posixpath.splitext(posixpath.basename(href))[0]))


def epub_cover(path):
    try:
        with zipfile.ZipFile(path) as archive:
            container = ElementTree.fromstring(_member(archive, "META-INF/container.xml", XML_LIMIT))
            rootfiles = [node.get("full-path", "") for node in _tags(container, "rootfile")]
            if not rootfiles:
                return None
            package = _member_name("", rootfiles[0])
            opf = ElementTree.fromstring(_member(archive, package, XML_LIMIT))
            items = list(_tags(opf, "item"))
            cover_ids = {node.get("content") for node in _tags(opf, "meta")
                         if node.get("name", "").lower() == "cover" and node.get("content")}
            direct = [node.get("href", "") for node in items if "cover-image" in node.get("properties", "").split()]
            direct.extend(node.get("href", "") for node in items if node.get("id") in cover_ids)
            legacy = [node.get("href", "") for node in _tags(opf, "reference") if node.get("type") == "cover"]
            named = [node.get("href", "") for node in items if _named_cover(node)]
            for href in list(dict.fromkeys(direct + legacy + named))[:16]:
                try:
                    cover = _member_name(package, href)
                    if cover.lower().endswith((".xhtml", ".html", ".htm", ".svg")):
                        # A cover page may wrap a single raster image in HTML or SVG.
                        markup = BeautifulSoup(_member(archive, cover, XML_LIMIT), "html.parser")
                        refs = {tag.get("src") or tag.get("href") or tag.get("xlink:href")
                                for tag in markup.find_all(("img", "image"))} - {None, ""}
                        if len(refs) != 1:
                            continue
                        cover = _member_name(cover, refs.pop())
                    return jpeg_preview(_member(archive, cover, EPUB_IMAGE_LIMIT), UPLOAD_FORMATS + ("GIF",))
                except (KeyError, ValueError, OSError, RuntimeError, zipfile.BadZipFile):
                    continue
    except (KeyError, ValueError, OSError, RuntimeError, zipfile.BadZipFile, ElementTree.ParseError):
        pass
    return None


def _pdf_cover_traits(page):
    """Use a tiny render to tell illustrated pages from blanks and dense text."""
    width, height = page.get_size()
    if not all(math.isfinite(side) and side > 0 for side in (width, height)):
        return 0, 0, ""
    with closing(page.render(scale=144 / max(width, height), draw_annots=False)) as bitmap:
        with bitmap.to_pil() as pixels, pixels.convert("RGB") as rgb:
            dark = colored = 0
            colors = rgb.get_flattened_data() if hasattr(rgb, "get_flattened_data") else rgb.getdata()
            for r, g, b in colors:
                low, high = min(r, g, b), max(r, g, b)
                dark += low < 218
                colored += high - low > 35
            area = rgb.width * rgb.height
    text = ""
    try:
        with closing(page.get_textpage()) as content:
            text = content.get_text_range(0, min(content.count_chars(), 1200), force_this=True)
    except Exception:
        pass  # Scanned covers have no text layer.
    return dark / area, colored / area, "".join(text.casefold().split())


def pdf_cover_page(path):
    """Keep a normal first page; skip only likely wrappers when there is a good candidate."""
    chosen = fallback = None
    try:
        with PDFIUM_LOCK, closing(pdfium.PdfDocument(str(path))) as document:
            for index in range(min(PDF_COVER_PAGES, len(document))):
                with closing(document[index]) as page:
                    ink, color, text = _pdf_cover_traits(page)
                promo = any(marker in text for marker in _PROMO_TEXT)
                front_matter = any(marker in text for marker in _FRONT_MATTER)
                blank = ink < 0.012 and len(text) < 6
                likely_wrapper = blank or promo or front_matter or (ink < 0.22 and color < 0.04 and len(text) > 320)
                if index == 0:
                    if not likely_wrapper and (ink >= 0.17 or color >= 0.05):
                        chosen = 1
                        break
                    if not likely_wrapper:
                        fallback = 1   # Preserve sparse, minimalist covers if no stronger candidate exists.
                elif not likely_wrapper:
                    illustrated = len(text) < 280 and ((color >= 0.12 and ink >= 0.18) or ink >= 0.4)
                    if illustrated:
                        chosen = index + 1
                        break
        return chosen or fallback
    except CoverError:
        raise
    except Exception as exc:
        raise CoverError("无法从 PDF 原书提取封面") from exc


def pdf_cover(path):
    page = pdf_cover_page(path)
    return render_pdf_page(path, page) if page else None


def render_pdf_page(path, page):
    if page < 1:
        raise CoverError("页码超出原文 PDF 范围")
    try:
        with PDFIUM_LOCK, closing(pdfium.PdfDocument(str(path))) as document:
            if page > len(document):
                raise CoverError("页码超出原文 PDF 范围")
            with closing(document[page-1]) as selected:
                dimensions = selected.get_size()
                if not all(math.isfinite(side) and side > 0 for side in dimensions):
                    raise CoverError("PDF 页面尺寸无效")
                with closing(selected.render(scale=min(2, MAX_SIDE / max(dimensions)), draw_annots=False)) as bitmap:
                    with bitmap.to_pil() as pixels:
                        image = pixels.convert("RGB")
        with image, io.BytesIO() as raw:
            image.save(raw, "PNG")
            return jpeg_preview(raw.getvalue(), ("PNG",))
    except CoverError:
        raise
    except Exception as exc:
        raise CoverError("无法渲染所选 PDF 页面") from exc


def import_cover(path, fmt):
    """Best-effort source thumbnail; a cover failure never invalidates a book."""
    if fmt not in ("pdf", "epub"):
        return None
    try:
        if path.stat().st_size <= BOOK_SOURCE_LIMIT:
            return epub_cover(path) if fmt == "epub" else pdf_cover(path)
    except (CoverError, OSError):
        pass
    return None


def save_import_cover(db, version_id, fmt, jpeg):
    if jpeg:
        db.execute("""INSERT INTO automatic_covers(version_id,revision,jpeg) VALUES(?,?,?)
                      ON CONFLICT(version_id) DO UPDATE SET revision=excluded.revision,jpeg=excluded.jpeg,retry_after=NULL
                      WHERE automatic_covers.revision IS NULL""", (version_id, _revision(fmt, None, jpeg), jpeg))


def _revision(source, page, image):
    return hashlib.sha256(f"{source}:{page or 0}:".encode() + image).hexdigest()


def _metadata(row):
    if row["revision"] is None:
        return {"state": "pending"} if row["pending"] else {"state": "missing"}
    cover = {"state": "ready", "revision": row["revision"], "source": row["source"]}
    if row["page"] is not None:
        cover["page"] = row["page"]
    return cover


def cover_rows(db, where="", args=(), *, image=False):
    """Read only the winning metadata for each book; lists never select JPEGs."""
    jpeg_auto = ",c.jpeg" if image else ""
    jpeg_manual = ",m.jpeg" if image else ""
    selected = {}
    automatic = f"""SELECT v.book_id,c.revision,v.format AS source,NULL AS page,
                         (c.version_id IS NULL OR c.retry_after<=CAST(strftime('%s','now') AS INTEGER)+{CLAIM_TIME}) AS pending{jpeg_auto}
                     FROM versions v JOIN books ON books.id=v.book_id
                     LEFT JOIN automatic_covers c ON c.version_id=v.id{where}
                     {"AND" if where else "WHERE"}
                     (c.revision IS NOT NULL OR (v.available=1 AND
                         (v.format='epub' OR (v.format='pdf' AND v.pages>0))))
                     ORDER BY v.format,v.created,v.id"""
    for row in db.execute(automatic, args):
        current = selected.get(row["book_id"])
        if current is None or (current["revision"] is None and (row["revision"] is not None or row["pending"])):
            selected[row["book_id"]] = row
    for row in db.execute(f"""SELECT m.book_id,m.revision,m.source,m.page,0 AS pending{jpeg_manual}
                              FROM manual_covers m JOIN books ON books.id=m.book_id{where}""", args):
        selected[row["book_id"]] = row
    return selected


def cover_metadata(db, where="", args=()):
    return {bid: _metadata(row) for bid, row in cover_rows(db, where, args).items()}


def backup_manual_covers(db):
    return [{**dict(row), "jpeg": base64.b64encode(row["jpeg"]).decode("ascii")}
            for row in db.execute("SELECT book_id,revision,source,page,version_id,jpeg FROM manual_covers")]


def restore_manual_covers(db, rows):
    if not isinstance(rows, list):
        raise ValueError("备份封面格式无效")
    for row in rows:
        if not isinstance(row, dict) or set(row) != {"book_id", "revision", "source", "page", "version_id", "jpeg"}:
            raise ValueError("备份封面格式无效")
        bid, source, page, vid, encoded = (row[key] for key in ("book_id", "source", "page", "version_id", "jpeg"))
        if (not isinstance(bid, str) or source not in ("upload", "page")
                or not isinstance(encoded, str) or len(encoded) > 4 * ((JPEG_LIMIT + 2) // 3)
                or (source == "upload" and (page is not None or vid is not None))
                or (source == "page" and (type(page) is not int or page < 1 or vid is not None and not isinstance(vid, str)))):
            raise ValueError("备份封面格式无效")
        jpeg = base64.b64decode(encoded, validate=True)
        if len(jpeg) > JPEG_LIMIT or row["revision"] != _revision(source, page, jpeg):
            raise ValueError("备份封面内容无效")
        try:
            with Image.open(io.BytesIO(jpeg), formats=("JPEG",)) as image:
                if max(image.size) > MAX_SIDE:
                    raise ValueError("备份封面尺寸无效")
                image.load()
        except (OSError, EOFError, SyntaxError, Image.DecompressionBombError) as exc:
            raise ValueError("备份封面内容无效") from exc
        if vid and not db.execute("SELECT 1 FROM versions WHERE id=? AND book_id=? AND format='pdf'", (vid, bid)).fetchone():
            vid = None  # The image remains useful when the original version is absent.
        db.execute("INSERT OR IGNORE INTO manual_covers(book_id,revision,source,page,version_id,jpeg) VALUES(?,?,?,?,?,?)",
                   (bid, row["revision"], source, page, vid, jpeg))


def _require_book(db, bid):
    if not db.execute("""SELECT 1 FROM books WHERE id=?
                         AND NOT EXISTS (SELECT 1 FROM removed_books WHERE book_id=?)""", (bid, bid)).fetchone():
        raise HTTPException(404, "图书已移出或不存在")


def _cover(db, bid):
    row = cover_rows(db, " WHERE books.id=?", (bid,), image=True).get(bid)
    return (_metadata(row), row["jpeg"]) if row else ({"state": "missing"}, None)


def _get_cover(store, bid):
    with store.db() as db:
        db.execute("BEGIN")
        _require_book(db, bid)
        return _cover(db, bid)


def _original_cover_source(store, roots, version):
    return version_file(store, version, roots, prefer_derived=False, max_size=BOOK_SOURCE_LIMIT)


def backfill_one(store, roots):
    """Claim at most one suitable source, never competing with foreground jobs."""
    tick = int(time.time())
    with store.db() as db:
        row = db.execute("""SELECT v.* FROM versions v JOIN books b ON v.book_id=b.id
                      LEFT JOIN automatic_covers c ON c.version_id=v.id
                      WHERE v.available=1 AND (v.format='epub' OR (v.format='pdf' AND v.pages>0))
                      AND (c.version_id IS NULL OR c.retry_after<=?)
                      AND NOT EXISTS (SELECT 1 FROM jobs WHERE status IN ('queued','running'))
                      AND NOT EXISTS (SELECT 1 FROM removed_books r WHERE r.book_id=b.id)
                      AND NOT EXISTS (SELECT 1 FROM manual_covers m WHERE m.book_id=b.id)
                      AND NOT EXISTS (SELECT 1 FROM versions ready JOIN automatic_covers a ON a.version_id=ready.id
                                      WHERE ready.book_id=b.id AND a.revision IS NOT NULL)
                      ORDER BY b.favorite DESC,b.created DESC,v.format,v.created,v.id LIMIT 1""", (tick,)).fetchone()
        if row is None:
            return False
        version = dict(row)
        lease = tick + CLAIM_TIME
        if not db.execute("""INSERT INTO automatic_covers(version_id,retry_after) VALUES(?,?)
                          ON CONFLICT(version_id) DO UPDATE SET retry_after=excluded.retry_after
                          WHERE automatic_covers.retry_after<=?""", (version["id"], lease, tick)).rowcount:
            return False
    jpeg = None
    retry = None
    try:
        path = _original_cover_source(store, roots, version)
        jpeg = epub_cover(path) if version["format"] == "epub" else pdf_cover(path)
        if jpeg:
            _original_cover_source(store, roots, version)
    except VersionFileError as exc:
        jpeg = None
        # A remount or authorized rescan can make these source bytes accessible.
        if exc.status in (403, 404, 409):
            retry = tick + RETRY_DELAY
    except CoverError:
        pass
    revision = _revision(version["format"], None, jpeg) if jpeg else None
    store.run("""UPDATE automatic_covers SET jpeg=?,revision=?,retry_after=?
                 WHERE version_id=? AND retry_after=?
                 AND NOT EXISTS (SELECT 1 FROM removed_books WHERE book_id=?)""",
              (jpeg, revision, retry, version["id"], lease, version["book_id"]))
    return True


def _upload(raw):
    if not isinstance(raw, str) or not raw:
        raise HTTPException(422, "请提供 JPEG、PNG 或 WebP 封面")
    if len(raw) > 4 * ((UPLOAD_LIMIT + 2) // 3):
        raise HTTPException(413, "上传的封面不能超过 2 MB")
    try:
        data = base64.b64decode(raw, validate=True)
        if len(data) > UPLOAD_LIMIT:
            raise HTTPException(413, "上传的封面不能超过 2 MB")
        return jpeg_preview(data)
    except (ValueError, OSError) as exc:
        raise HTTPException(422, "无法读取封面；请选择有效的 JPEG、PNG 或 WebP 图片") from exc


def _change_cover(store, roots, bid, body):
    action = body.get("action")
    if action not in ("upload", "page", "reset"):
        raise HTTPException(422, "封面操作无效")
    with store.db() as db:
        _require_book(db, bid)
        if action == "page":
            vid, page = body.get("version"), body.get("page")
            if not isinstance(vid, str) or len(vid) > 128 or type(page) is not int or page < 1:
                raise HTTPException(422, "请选择有效的原文 PDF 页码")
            version = db.execute("SELECT * FROM versions WHERE id=? AND book_id=? AND format='pdf'", (vid, bid)).fetchone()
            if version is None:
                raise HTTPException(404, "该 PDF 版本不属于当前图书")
            if page > version["pages"]:
                raise HTTPException(422, "页码超出原文 PDF 范围")
    if action == "upload":
        jpeg = _upload(body.get("image"))
        page = vid = None
    elif action == "page":
        if not _manual_render.acquire(blocking=False):
            raise HTTPException(429, "正在渲染另一个封面，请稍后重试")
        try:
            path = _original_cover_source(store, roots, version)
            jpeg = render_pdf_page(path, page)
            _original_cover_source(store, roots, version)
        except VersionFileError as exc:
            raise HTTPException(exc.status, exc.detail) from exc
        except CoverError as exc:
            raise HTTPException(422, str(exc)) from exc
        finally:
            _manual_render.release()
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        _require_book(db, bid)
        if action == "reset":
            db.execute("DELETE FROM manual_covers WHERE book_id=?", (bid,))
        else:
            if action == "page" and not db.execute(
                "SELECT 1 FROM versions WHERE id=? AND book_id=? AND hash=? AND path=?",
                (vid, bid, version["hash"], version["path"]),
            ).fetchone():
                raise HTTPException(409, "PDF 版本已变更，请重试")
            db.execute("INSERT OR REPLACE INTO manual_covers(book_id,revision,source,page,version_id,jpeg) VALUES(?,?,?,?,?,?)",
                       (bid, _revision(action, page, jpeg), action, page, vid, jpeg))
        return _cover(db, bid)


async def _body(request):
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 4 * ((UPLOAD_LIMIT + 2) // 3) + 4096:
            raise HTTPException(413, "封面请求过大")
        raw.extend(chunk)
    try:
        body = json.loads(raw)
    except (ValueError, RecursionError) as exc:
        raise HTTPException(422, "封面请求格式无效") from exc
    if not isinstance(body, dict):
        raise HTTPException(422, "封面请求格式无效")
    return body


def _mobile_cover(library, result):
    cover, jpeg = result
    return {"library": library, **cover, **({"image": base64.b64encode(jpeg).decode("ascii")} if jpeg else {})}


def add_cover_routes(router: APIRouter, store, roots, *, library=None):
    if library is not None:
        @router.get("/cover/{bid}")
        def mobile_cover(bid: str):
            return _mobile_cover(library, _get_cover(store, bid))

        @router.post("/cover/{bid}")
        async def change_mobile_cover(bid: str, request: Request):
            body = await _body(request)
            if body.get("library") != library:
                raise HTTPException(409, "此设备绑定的书库与当前 NAS 不同")
            return _mobile_cover(library, await run_in_threadpool(_change_cover, store, roots, bid, body))
        return

    @router.get("/api/books/{bid}/cover")
    def cover(bid: str, request: Request):
        metadata, jpeg = _get_cover(store, bid)
        if not jpeg:
            raise HTTPException(404, "暂无封面")
        etag = '"' + metadata["revision"] + '"'
        headers = {"ETag": etag, "Cache-Control": "private, no-cache", "Vary": "Cookie"}
        tags = request.headers.get("if-none-match", "").split(",")
        if any(tag.strip().removeprefix("W/") in (etag, "*") for tag in tags):
            return Response(status_code=304, headers=headers)
        return Response(jpeg, media_type="image/jpeg", headers=headers)

    @router.post("/api/books/{bid}/cover")
    async def change_web_cover(bid: str, request: Request):
        metadata, _ = await run_in_threadpool(_change_cover, store, roots, bid, await _body(request))
        return metadata
