"""The public reading API must never reuse the single-user personal tables."""
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.storage import Store, now


@pytest.fixture
def personal(tmp_path):
    from app.web_personal import install_personal_routes
    from app.web_accounts import initialize_web, install_account_routes

    store = Store(tmp_path / "data")
    initialize_web(store)
    app = FastAPI()
    install_account_routes(app, store)
    install_personal_routes(app, store)
    clients = []
    for suffix in ("alice", "bob"):
        client = TestClient(app, headers={"X-Requested-With": "NASReader"})
        registered = client.post("/api/auth/register", json={
            "username": suffix, "email": f"{suffix}@example.com", "password": "Good-password-456!",
        })
        assert registered.status_code == 200, registered.text
        login = client.post("/api/auth/login", json={"username": suffix, "password": "Good-password-456!"})
        assert login.status_code == 200, login.text
        clients.append(client)
    for bid in ("free", "vip", "draft", "removed", "other"):
        store.run("INSERT INTO books(id,title,created,updated) VALUES(?,?,?,?)", (bid, bid, now(), now()))
        store.run("INSERT INTO versions(id,book_id,format,available,created,pages,text_pages) VALUES(?,?,?,1,?,10,10)", (f"v-{bid}", bid, "txt", now()))
        store.run("INSERT INTO web_book_policies(book_id,access_mode,published,preview_pages,preview_chars) VALUES(?,?,?,?,?)", (bid, "vip" if bid == "vip" else "free", bid != "draft", 5, 2000))
    store.run("INSERT INTO removed_books(book_id,removed_at) VALUES('removed',?)", (now(),))
    store.run("INSERT INTO versions(id,book_id,format,available,created) VALUES('v-offline','free','txt',0,?)", (now(),))
    yield store, app, *clients
    for client in clients:
        client.close()


def note(client, **patch):
    response = client.post("/api/notes", json={"book_id": "free", "version_id": "v-free", "note": "private", **patch})
    assert response.status_code == 200, response.text
    return response.json()


def shelf(client, **patch):
    response = client.post("/api/shelves", json={"name": "私人书单", "book_ids": ["free"], **patch})
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize("method,path,body", [
    ("get", "/api/notes", None), ("get", "/api/preferences", None),
    ("get", "/api/shelves", None), ("get", "/api/statistics", None),
    ("put", "/api/progress/v-free", {"fraction": .3}),
    ("patch", "/api/books/free/state", {"favorite": True}),
])
def test_anonymous_personal_access_denied(personal, method, path, body):
    _, app, _, _ = personal
    with TestClient(app) as visitor:
        args = {} if body is None else {"json": body}
        assert getattr(visitor, method)(path, **args).status_code == 401


def test_notes_are_private_and_revisions_prevent_lost_updates(personal):
    store, _, a, b = personal
    n = note(a, anchor={"section": 2}, important=True)
    assert n["anchor"] == {"section": 2}
    assert n["important"] is True and n["revision"] == 1
    assert b.get("/api/notes").json() == []
    assert b.patch(f"/api/notes/{n['id']}", json={"revision": 1, "note": "stolen"}).status_code == 404
    assert b.delete(f"/api/notes/{n['id']}").status_code == 404
    assert a.patch(f"/api/notes/{n['id']}", json={"revision": 0, "note": "stale"}).status_code == 409
    edited = a.patch(f"/api/notes/{n['id']}", json={"revision": 1, "note": "updated"}).json()
    assert edited["revision"] == 2 and edited["note"] == "updated"
    assert a.get("/api/notes?book_id=other").json() == []
    assert a.delete(f"/api/notes/{n['id']}").status_code == 200
    assert a.get("/api/notes").json() == []
    assert store.rows("SELECT * FROM notes") == []


def test_progress_favorites_and_status_never_modify_public_books(personal):
    store, _, a, b = personal
    assert a.put("/api/progress/v-free", json={"section": 2, "fraction": .4}).json() == {"section": 2, "fraction": .4}
    assert b.get("/api/progress/v-free").json() == {}
    assert a.get("/api/progress/v-free").json()["fraction"] == .4
    assert a.patch("/api/books/free/state", json={"favorite": True}).json() == {"favorite": True, "status": "reading"}
    assert b.patch("/api/books/free/state", json={"favorite": False}).json() == {"favorite": False, "status": "to_read"}
    assert a.put("/api/progress/v-free", json={"completed": True, "fraction": 1}).status_code == 200
    assert a.patch("/api/books/free/state", json={}).json()["status"] == "finished"
    assert a.put("/api/progress/v-free", json={"fraction": .1}).status_code == 200
    assert a.patch("/api/books/free/state", json={}).json()["status"] == "finished"
    assert a.put("/api/progress/v-free", json={"restart": True}).status_code == 200
    assert a.patch("/api/books/free/state", json={}).json()["status"] == "reading"
    assert a.put("/api/progress/v-free", json={"restart": True, "completed": True}).status_code == 422
    assert a.patch("/api/books/free/state", json={"status": "made-up"}).status_code == 400
    assert store.one("SELECT favorite,status FROM books WHERE id='free'") == {"favorite": False, "status": "to_read"}
    assert store.rows("SELECT * FROM progress") == []


def test_preferences_are_validated_and_scoped(personal):
    store, _, a, b = personal
    assert a.patch("/api/preferences", json={"theme": "dark", "fontSize": 24}).json() == {"theme": "dark", "fontSize": 24}
    assert a.patch("/api/preferences", json={"pdfCrop": True}).json()["theme"] == "dark"
    assert b.get("/api/preferences").json() == {}
    assert a.patch("/api/preferences", json={"theme": "bad"}).status_code == 400
    assert a.get("/api/preferences").json()["theme"] == "dark"
    assert store.rows("SELECT * FROM preferences") == []


def test_epub_appearance_is_persisted_per_account(personal):
    _, _, a, b = personal
    settings = {"epubTypography": "custom", "epubSpread": "double", "epubWidth": "fill"}
    assert a.patch("/api/preferences", json=settings).json() == settings
    assert b.get("/api/preferences").json() == {}
    assert a.patch("/api/preferences", json={"epubTypography": "default"}).status_code == 400
    assert a.patch("/api/preferences", json={"epubSpread": True}).status_code == 400
    assert a.patch("/api/preferences", json={"epubWidth": "oversized"}).status_code == 400
    assert a.get("/api/preferences").json() == settings


def test_pdf_automatic_layout_preferences_are_independent(personal):
    _, _, a, b = personal
    settings = {"pdfFit": "auto", "pdfSpread": "double", "pdfTextSpread": "single"}
    assert a.patch("/api/preferences", json=settings).json() == settings
    assert a.patch("/api/preferences", json={"pdfSpread": 2}).status_code == 400
    assert a.get("/api/preferences").json() == settings
    assert b.get("/api/preferences").json() == {}


def test_legacy_personal_records_never_appear_for_public_accounts(personal):
    store, _, a, b = personal
    store.run("INSERT INTO preferences(key,value) VALUES('reader',?)", ('{"theme":"dark"}',))
    store.run("INSERT INTO notes(id,book_id,note,updated) VALUES('old-note','free','legacy private note',?)", (now(),))
    store.run("INSERT INTO progress VALUES('v-free',?,?)", ('{"fraction":0.8}', now()))
    store.run("INSERT INTO shelves VALUES('old-shelf','legacy private shelf',?)", ('["free"]',))
    store.run("UPDATE books SET favorite=1,status='finished' WHERE id='free'")
    for client in (a, b):
        assert client.get("/api/notes").json() == []
        assert client.get("/api/preferences").json() == {}
        assert client.get("/api/progress/v-free").json() == {}
        assert client.get("/api/shelves").json() == []
        assert client.patch("/api/books/free/state", json={}).json() == {"favorite": False, "status": "to_read"}


def test_shelves_are_private_and_all_mutations_check_owner(personal):
    _, _, a, b = personal
    s = shelf(a)
    assert s["book_ids"] == ["free"]
    assert b.get("/api/shelves").json() == []
    for method, tail, body in [
        ("patch", "/name", {"name": "stolen"}),
        ("put", "", {"name": "stolen", "book_ids": ["free"]}),
        ("put", "/books/order", {"book_ids": ["free"], "expected_ids": ["free"]}),
        ("post", "/move", {"book_id": "free", "direction": 1}),
        ("post", "/books", {"book_ids": ["other"]}),
    ]:
        assert getattr(b, method)(f"/api/shelves/{s['id']}{tail}", json=body).status_code == 404
    assert b.delete(f"/api/shelves/{s['id']}").status_code == 404
    assert a.get("/api/shelves").json()[0]["name"] == "私人书单"
    assert a.delete(f"/api/shelves/{s['id']}").status_code == 200


def test_shelf_reorder_add_move_and_legacy_update(personal):
    _, _, a, _ = personal
    s = shelf(a)
    t = shelf(a, name="second", book_ids=[])
    path = f"/api/shelves/{s['id']}"
    assert a.patch(path + "/name", json={"name": "  renamed  "}).json()["name"] == "renamed"
    assert a.post(path + "/books", json={"book_ids": ["vip", "other", "vip"]}).json()["book_ids"] == ["free", "vip", "other"]
    assert a.post(path + "/move", json={"book_id": "other", "direction": -1}).json()["book_ids"] == ["free", "other", "vip"]
    assert a.put(path + "/books/order", json={"book_ids": ["vip", "free", "other"], "expected_ids": ["free", "other", "vip"]}).status_code == 200
    assert a.put(path + "/books/order", json={"book_ids": ["vip", "free", "other"], "expected_ids": ["free", "other", "vip"]}).status_code == 409
    assert a.put(path, json={"name": "legacy", "book_ids": ["other", "free", "vip"]}).status_code == 200
    assert a.put(path, json={"name": "legacy", "book_ids": ["free"]}).status_code == 409
    assert a.put("/api/shelves/order", json={"ids": [t["id"], s["id"]], "expected_ids": [s["id"], t["id"]]}).status_code == 200
    assert [r["id"] for r in a.get("/api/shelves").json()] == [t["id"], s["id"]]
    assert a.put("/api/shelves/order", json={"ids": [s["id"], t["id"]], "expected_ids": [s["id"], t["id"]]}).status_code == 409


@pytest.mark.parametrize("bid", ["draft", "removed", "missing"])
def test_invisible_books_rejected_for_all_personal_references(personal, bid):
    _, _, a, _ = personal
    s = shelf(a)
    assert a.get("/api/notes", params={"book_id": bid}).status_code == 404
    assert a.post("/api/notes", json={"book_id": bid}).status_code == 404
    assert a.patch(f"/api/books/{bid}/state", json={"favorite": True}).status_code == 404
    assert a.get(f"/api/progress/v-{bid}").status_code == 404
    assert a.put(f"/api/progress/v-{bid}", json={"fraction": .4}).status_code == 404
    assert a.post("/api/shelves", json={"name": "bad", "book_ids": [bid]}).status_code == 404
    assert a.post(f"/api/shelves/{s['id']}/books", json={"book_ids": [bid]}).status_code == 404


def test_unavailable_or_mismatched_versions_rejected_and_vip_preview_allowed(personal):
    _, _, a, _ = personal
    for vid in ("v-offline", "v-other", "v-missing"):
        response = a.post("/api/notes", json={"book_id": "free", "version_id": vid})
        assert response.status_code in (400, 404)
    assert a.get("/api/progress/v-offline").status_code == 404
    assert note(a, book_id="vip", version_id="v-vip")["book_id"] == "vip"
    assert a.put("/api/progress/v-vip", json={"fraction": .1}).status_code == 200


def test_trial_cannot_mark_the_complete_book_finished(personal):
    _, _, a, _ = personal
    assert a.put("/api/progress/v-vip", json={"fraction": 1, "completed": True}).status_code == 403
    assert a.patch("/api/books/vip/state", json={"status": "finished"}).status_code == 403
    assert a.patch("/api/books/vip/state", json={}).json()["status"] == "to_read"
    assert a.get("/api/progress/v-vip").json() == {}


def test_hidden_existing_notes_and_shelf_members_do_not_leak(personal):
    store, _, a, _ = personal
    n = note(a)
    s = shelf(a)
    store.run("UPDATE web_book_policies SET published=0 WHERE book_id='free'")
    assert a.get("/api/notes").json() == []
    assert a.patch(f"/api/notes/{n['id']}", json={"revision": 1, "note": "hidden"}).status_code == 404
    assert a.get("/api/shelves").json()[0]["book_ids"] == []
    assert a.post(f"/api/shelves/{s['id']}/move", json={"book_id": "free", "direction": 1}).status_code == 404


def test_activity_and_statistics_are_private_and_idempotent(personal):
    store, _, a, b = personal
    end = datetime.now(timezone.utc) - timedelta(seconds=5)
    body = {"id": "same-client-id", "book_id": "free", "version_id": "v-free", "start": (end - timedelta(seconds=20)).isoformat(), "end": end.isoformat(), "exposures": [{"anchor": "p1", "words": 50}]}
    assert a.post("/api/activity", json=body).status_code == 200
    assert a.post("/api/activity", json=body).status_code == 200
    day = end.date().isoformat()
    own = a.get("/api/statistics", params={"start": day, "end": day, "tz": "UTC"}).json()
    other = b.get("/api/statistics", params={"start": day, "end": day, "tz": "UTC"}).json()
    assert own["seconds"] == 20 and own["words"] == 50 and own["books"] == 1
    assert other["seconds"] == 0 and other["words"] == 0 and other["per_book"] == {}
    assert "draft" not in own["titles"] and "removed" not in own["titles"]
    assert a.get("/api/statistics?tz=Not/AZone").status_code == 400
    assert a.post("/api/activity", json={**body, "version_id": "v-other"}).status_code in (400, 404)
    assert a.post("/api/activity", json={**body, "start": "bad"}).status_code == 400
    assert store.rows("SELECT * FROM intervals") == store.rows("SELECT * FROM exposures") == []
    assert b.post("/api/activity", json=body).status_code == 200
    assert b.get("/api/statistics", params={"start": day, "end": day, "tz": "UTC"}).json()["seconds"] == 20


def test_hidden_shelf_members_do_not_prevent_visible_reorder(personal):
    store, _, a, _ = personal
    s = shelf(a, book_ids=['free', 'vip', 'other'])
    store.run("UPDATE web_book_policies SET published=0 WHERE book_id='vip'")
    path = f"/api/shelves/{s['id']}"
    assert a.get('/api/shelves').json()[0]['book_ids'] == ['free', 'other']
    ordered = a.put(path + '/books/order', json={'expected_ids': ['free', 'other'], 'book_ids': ['other', 'free']})
    assert ordered.status_code == 200, ordered.text
    assert ordered.json()['book_ids'] == ['other', 'free']
    moved = a.post(path + '/move', json={'book_id': 'free', 'direction': -1})
    assert moved.status_code == 200, moved.text
    assert moved.json()['book_ids'] == ['free', 'other']


def test_statistics_rejects_date_arithmetic_overflow(personal):
    _, _, a, _ = personal
    assert a.get('/api/statistics?start=9999-12-31&end=9999-12-31').status_code == 400


