import base64
import io
from pathlib import Path
import zipfile

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject


@pytest.fixture
def library(tmp_path):
    from app.main import create_app

    app = create_app(tmp_path / "data", [tmp_path / "library"], False)
    with TestClient(app, headers={"X-Requested-With": "NASReader"}) as client:
        token = (app.state.store.root / "setup-token.txt").read_text().strip()
        client.post("/api/auth/setup", json={"token": token, "password": "secure-cover-password"}).raise_for_status()
        yield client


def image(color, fmt="PNG"):
    out = io.BytesIO()
    Image.new("RGB", (240, 360), color).save(out, fmt)
    return out.getvalue()


def color(content):
    with Image.open(io.BytesIO(content)) as cover:
        assert cover.format == "JPEG"
        assert len(content) <= 90 * 1024
        assert max(cover.size) <= 560
        return cover.getpixel((40, 40))


def epub(declaration):
    raw = io.BytesIO()
    with zipfile.ZipFile(raw, "w") as archive:
        archive.writestr("META-INF/container.xml", '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>')
        meta = '<meta name="cover" content="declared"/>' if declaration == "epub2" else ""
        props = 'properties="cover-image"' if declaration == "epub3" else ""
        href = "https://example.test/cover.png" if declaration == "remote" else "media/My%20Cover.png"
        if declaration == "named":
            href = "front-cover.xhtml"
        if declaration == "remote":
            props = 'properties="cover-image"'
        archive.writestr("OPS/book.opf", f'<package xmlns="http://www.idpf.org/2007/opf"><metadata>{meta}</metadata><manifest><item id="wrong" href="other.png" media-type="image/png"/><item id="declared" href="{href}" media-type="image/png" {props}/></manifest></package>')
        archive.writestr("OPS/other.png", image("blue"))
        archive.writestr("OPS/media/My Cover.png", image("red"))
        if declaration == "named":
            archive.writestr("OPS/front-cover.xhtml", '<html><body><img src="media/My%20Cover.png"/></body></html>')
    return raw.getvalue()


def upload(client, name, data):
    return client.post("/api/upload", files={"file": (name, data)}).raise_for_status().json()


def worker(client):
    from app.worker import process_one
    from app.covers import backfill_one

    store, roots = client.app.state.store, client.app.state.roots
    while process_one(store, roots):
        pass
    return backfill_one(store, roots)


@pytest.mark.parametrize("spec", ["epub2", "epub3", "named"])
def test_import_uses_identifiable_epub_cover_and_manual_reset_restores_it(library, spec):
    original = epub(spec)
    book = upload(library, "cover.epub", original)
    bid = book["id"]
    path = f"/api/books/{bid}/cover"
    assert book["cover"]["state"] == "ready"
    metadata = library.get("/api/books").json()["books"][0]["cover"]
    assert metadata == {"state": "ready", "source": "epub", "revision": metadata["revision"]}
    first = library.get(path).raise_for_status()
    assert first.headers["content-type"] == "image/jpeg"
    assert "private" in first.headers["cache-control"]
    assert color(first.content)[0] > 240
    assert library.get(path, headers={"If-None-Match": first.headers["etag"]}).status_code == 304

    override = library.post(path, json={"action": "upload", "image": base64.b64encode(image("blue")).decode()}).raise_for_status().json()
    assert override["source"] == "upload" and override["revision"] != metadata["revision"]
    assert library.get(path, headers={"If-None-Match": first.headers["etag"]}).status_code == 200
    assert not worker(library)
    assert color(library.get(path).content)[2] > 240
    assert library.post(path, json={"action": "reset"}).raise_for_status().json() == metadata
    assert Path(book["versions"][0]["path"]).read_bytes() == original


@pytest.mark.parametrize("spec", ["none", "remote"])
def test_epub_without_an_embedded_cover_stays_missing_after_one_attempt(library, spec):
    book = upload(library, "no-cover.epub", epub(spec))
    assert worker(library)
    assert not worker(library)
    assert library.get("/api/books/" + book["id"]).json()["cover"] == {"state": "missing"}


def test_mobile_cover_writes_require_library_and_auth_and_read_is_bounded(library):
    book = upload(library, "cover.txt", b"Chapter 1")
    bid = book["id"]
    path = f"/api/mobile/cover/{bid}"
    identity = library.get("/api/mobile/identity").json()
    lib = identity["library"]
    assert "book-covers" in identity["capabilities"]
    assert library.get(path).json() == {"library": lib, "state": "missing"}
    payload = {"action": "upload", "image": base64.b64encode(image("green", "WEBP")).decode()}
    assert library.post(path, json={**payload, "library": "a" * 32}).status_code == 409
    with TestClient(library.app) as guest:
        assert guest.get(path).status_code == 401
        assert guest.get(f"/api/books/{bid}/cover").status_code == 401
        assert guest.post(path, json={**payload, "library": lib}, headers={"X-Requested-With": "NASReader"}).status_code == 401
    result = library.post(path, json={**payload, "library": lib}).raise_for_status().json()
    response = library.get(path).raise_for_status()
    assert response.headers["cache-control"] == "no-store"
    assert len(response.content) < 124 * 1024
    assert response.json() == result
    assert (result["library"], result["state"], result["source"]) == (lib, "ready", "upload")
    assert color(base64.b64decode(result["image"]))[1] > 110
    assert library.post(path, json={"action": "upload", "library": lib, "image": "not-base64!"}).status_code == 422
    assert library.get(path).json() == result
    library.post("/api/books/remove", json={"book_ids": [bid]}).raise_for_status()
    assert library.get(path).status_code == 404
    assert library.post(path, json={"action": "reset", "library": lib}).status_code == 404


def test_pdf_page_must_belong_to_book_and_uses_verified_original(library, monkeypatch):
    from app import covers

    original = painted_pdf()
    book = upload(library, "cover.pdf", original)
    other = upload(library, "other.txt", b"Other")
    version = book["versions"][0]
    library.app.state.store.run("DELETE FROM automatic_covers WHERE version_id=?", (version["id"],))
    original_path = Path(version["path"])
    derived_path = library.app.state.store.root / "derived" / "fake.pdf"
    derived_path.write_bytes(b"not the original")
    library.app.state.store.run("UPDATE versions SET derived=? WHERE id=?", (str(derived_path), version["id"]))
    pages = []

    def renderer(source, page):
        assert source == original_path and source.read_bytes() == original
        pages.append(page)
        return image("red" if page == 1 else "blue", "JPEG")

    monkeypatch.setattr(covers, "render_pdf_page", renderer)
    assert worker(library) and pages == [1]
    path = f"/api/books/{book['id']}/cover"
    selection = {"action": "page", "version": version["id"], "page": 2}
    assert library.post(f"/api/books/{other['id']}/cover", json=selection).status_code == 404
    for page in [True, 0, 3]:
        assert library.post(path, json={**selection, "page": page}).status_code == 422
    result = library.post(path, json=selection).raise_for_status().json()
    assert result["source"] == "page" and result["page"] == 2 and pages == [1, 2]
    original_path.write_bytes(b"replacement text")
    assert library.post(path, json=selection).status_code == 409
    assert pages == [1, 2]
    assert color(library.get(path).content)[2] > 240


def painted_pdf(password=None, *, first_blank=False):
    writer = PdfWriter()
    for index, (r, b) in enumerate(((1, 0), (0, 1))):
        page = writer.add_blank_page(220, 320)
        if index == 0 and first_blank:
            continue
        painted = DecodedStreamObject()
        painted.set_data(f"{r} 0 {b} rg 0 0 220 320 re f\n".encode())
        page.replace_contents(painted)
    if password is not None:
        writer.encrypt(password, algorithm="AES-128")
    raw = io.BytesIO()
    writer.write(raw)
    return raw.getvalue()


def test_pdf_renderer_works_without_ghostscript(tmp_path):
    from app.covers import render_pdf_page

    pdf = tmp_path / "original.pdf"
    pdf.write_bytes(painted_pdf())
    assert color(render_pdf_page(pdf, 1))[0] > 240
    second = render_pdf_page(pdf, 2)
    assert color(second)[2] > 240
    with Image.open(io.BytesIO(second)) as rendered:
        assert rendered.size == (385, 560)


def test_pdf_import_skips_blank_first_page_and_refresh_replaces_only_automatic_covers(library):
    from app.cover_refresh import refresh_covers
    from app.covers import render_pdf_page, save_import_cover

    store = library.app.state.store
    book = upload(library, "blank-wrapper.pdf", painted_pdf(first_blank=True))
    path = f"/api/books/{book['id']}/cover"
    assert color(library.get(path).raise_for_status().content)[2] > 240
    version = book['versions'][0]
    # Simulate the legacy thumbnail of page 1.
    with store.db() as db:
        db.execute("DELETE FROM automatic_covers WHERE version_id=?", (version['id'],))
        save_import_cover(db, version['id'], 'pdf', render_pdf_page(version['path'], 1))
    roots = library.app.state.roots
    assert refresh_covers(store, roots)['replaced'] == 1
    assert color(library.get(path).raise_for_status().content)[0] > 240
    assert refresh_covers(store, roots, apply=True)['replaced'] == 1
    assert color(library.get(path).raise_for_status().content)[0] < 15
    library.post(path, json={"action": "upload", "image": base64.b64encode(image("red")).decode()}).raise_for_status()
    assert refresh_covers(store, roots, apply=True) == {}
    assert color(library.get(path).raise_for_status().content)[0] > 240


def test_pdf_keeps_minimalist_cover_instead_of_scanned_text_page(tmp_path):
    from app.covers import pdf_cover_page

    writer = PdfWriter()
    cover = writer.add_blank_page(220, 320)
    title = DecodedStreamObject()
    title.set_data(b'0 g 40 270 140 10 re f')
    cover.replace_contents(title)
    inside = writer.add_blank_page(220, 320)
    text_scan = DecodedStreamObject()
    text_scan.set_data(b'0 g ' + b' '.join(f'28 {y} 164 4 re f'.encode() for y in range(24, 288, 12)))
    inside.replace_contents(text_scan)
    path = tmp_path / 'book.pdf'
    with path.open('wb') as out:
        writer.write(out)
    assert pdf_cover_page(path) == 1


@pytest.mark.parametrize("password", [None, ""])
def test_import_exposes_pdf_thumbnail_even_with_worker_disabled(library, password):
    book = upload(library, "cover.pdf", painted_pdf(password))
    assert book["versions"][0]["pages"] == 2
    assert book["cover"]["source"] == "pdf"
    assert color(library.get(f"/api/books/{book['id']}/cover").raise_for_status().content)[0] > 240


def test_pdf_requiring_an_opening_password_stays_unavailable(library):
    book = upload(library, "locked.pdf", painted_pdf("fixture-password"))
    assert book["versions"][0]["error"]
    assert book["versions"][0]["pages"] == 0
    assert library.get(f"/api/books/{book['id']}/cover").status_code == 404


def test_reupload_retries_failed_pdf_and_keeps_catalogue_identity(library, monkeypatch):
    from app import library as book_library

    source = painted_pdf("")
    with monkeypatch.context() as patch:
        def dependency_error(*_):
            raise RuntimeError("cryptography>=3.1 is required for AES algorithm")
        patch.setattr(book_library, "extract", dependency_error)
        first = upload(library, "legacy-aes.pdf", source)
    store = library.app.state.store
    store.run("UPDATE books SET author=? WHERE id=?", ("管理员填写", first["id"]))
    assert first["versions"][0]["error"]
    assert first["versions"][0]["pages"] == 0
    fixed = upload(library, "legacy-aes.pdf", source)
    assert fixed["id"] == first["id"]
    assert fixed["versions"][0]["id"] == first["versions"][0]["id"]
    assert fixed["author"] == "管理员填写"
    assert fixed["versions"][0]["pages"] == 2 and not fixed["versions"][0]["error"]
    assert color(library.get(f"/api/books/{fixed['id']}/cover").raise_for_status().content)[0] > 240


def test_backfill_waits_for_jobs_and_keeps_removed_books_unprocessed(library):
    from app.covers import backfill_one

    store, roots = library.app.state.store, library.app.state.roots
    book = upload(library, "privately retained.epub", epub("epub3"))
    store.run("DELETE FROM automatic_covers WHERE version_id=?", (book["versions"][0]["id"],))
    assert not backfill_one(store, roots), "the import's layout job gets priority"
    library.post("/api/books/remove", json={"book_ids": [book["id"]]}).raise_for_status()
    assert not worker(library)
    library.post("/api/books/restore", json={"book_ids": [book["id"]]}).raise_for_status()
    assert worker(library)


def test_manual_cover_survives_export_and_restore(library, tmp_path):
    from app.main import create_app

    book = upload(library, "edited.txt", b"This book has a manual cover")
    path = f"/api/books/{book['id']}/cover"
    library.post(path, json={"action": "upload", "image": base64.b64encode(image("red")).decode()}).raise_for_status()
    exported = library.get("/api/backup").raise_for_status().json()
    with TestClient(create_app(tmp_path / "restored", [], False), headers={"X-Requested-With": "NASReader"}) as other:
        code = (other.app.state.store.root / "setup-token.txt").read_text().strip()
        other.post("/api/auth/setup", json={"token": code, "password": "secure-cover-password"}).raise_for_status()
        other.post("/api/restore", json=exported).raise_for_status()
        assert other.get(path).raise_for_status().content == library.get(path).content
