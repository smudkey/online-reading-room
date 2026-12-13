"""Wishlist entry and fulfillment rules shared by web, import and mobile."""
import re
import unicodedata

from fastapi import APIRouter, HTTPException

from .catalog_metadata import isbn_value
from .storage import now, uid

_ACTIVE_BOOKS = """SELECT b.id,b.title,b.author,b.isbn FROM books b
    WHERE NOT EXISTS(SELECT 1 FROM removed_books r WHERE r.book_id=b.id)
    AND EXISTS(SELECT 1 FROM versions v WHERE v.book_id=b.id AND v.available=1 AND v.error='')"""
_VIEW = """SELECT w.*, b.title AS book_title,
    CASE WHEN b.id IS NOT NULL AND r.book_id IS NULL AND EXISTS(
        SELECT 1 FROM versions v WHERE v.book_id=b.id AND v.available=1 AND v.error=''
    ) THEN 1 ELSE 0 END AS book_visible
    FROM wishlist w LEFT JOIN books b ON b.id=w.book_id
    LEFT JOIN removed_books r ON r.book_id=b.id"""


def normalize(value, title=False):
    text = " ".join(unicodedata.normalize("NFKC", value or "").lower().split())
    return text[1:-1].strip() if title and text.startswith("《") and text.endswith("》") else text


def edition_key(value):
    """Canonicalize ISBN-10 to the identical ISBN-13 edition."""
    code = isbn_value(value or "")
    if not code or len(code) == 13:
        return code or ""
    head = "978" + code[:9]
    return head + str((-sum(int(c) * (1 if i % 2 == 0 else 3) for i, c in enumerate(head))) % 10)


def source_isbn(value):
    if not isinstance(value, str):
        return ""
    value = re.sub(r"^(?:urn:)?isbn(?:-1[03])?\s*[:：]?\s*", "", value.strip(), flags=re.IGNORECASE)
    return isbn_value(value) or ""


def _key(row):
    return edition_key(row["isbn"]), normalize(row["title"], True), normalize(row["author"])


def _candidates(db, targets):
    keys, titles = {k[0] for k in targets if k[0]}, {k[1] for k in targets if not k[0]}
    by_edition, by_title = {}, {}
    if keys or titles:
        for book in db.execute(_ACTIVE_BOOKS):
            isbn, title, author = _key(book)
            if isbn in keys:
                by_edition.setdefault(isbn, []).append(book["id"])
            if title in titles:
                by_title.setdefault(title, []).append((book["id"], author))
    return {
        key: by_edition.get(key[0], []) if key[0]
        else [bid for bid, author in by_title.get(key[1], []) if not key[2] or key[2] == author]
        for key in targets
    }


def reconcile_wishlist(db):
    """Called after catalog changes, in the same SQLite transaction."""
    pending = db.execute("SELECT id,title,author,isbn FROM wishlist WHERE fulfilled_at IS NULL").fetchall()
    if not pending:
        return 0
    keys = [(row["id"], _key(row)) for row in pending]
    candidates = _candidates(db, {key for _, key in keys})
    timestamp = now()
    updates = [(timestamp, candidates[key][0], wid) for wid, key in keys if len(candidates[key]) == 1]
    if updates:
        db.executemany("UPDATE wishlist SET fulfilled_at=?,book_id=? WHERE id=? AND fulfilled_at IS NULL", updates)
    return len(updates)


def _row(record):
    return {**dict(record), "book_visible": bool(record["book_visible"])}


def list_wishes(store):
    with store.db() as db:
        items = [_row(x) for x in db.execute(_VIEW + " ORDER BY w.fulfilled_at IS NOT NULL,w.fulfilled_at DESC,w.created DESC")]
    return {"wishes": items}


def _input(value):
    values = {}
    for field, limit in (("title", 240), ("author", 240), ("isbn", 40), ("note", 1000)):
        text = value.get(field, "")
        if not isinstance(text, str) or len(text.strip()) > limit:
            raise HTTPException(400, "心愿资料格式不正确，或超过长度限制。")
        values[field] = text.strip()
    if not normalize(values["title"], True):
        raise HTTPException(400, "请填写想读的书名。")
    isbn = isbn_value(values["isbn"])
    if isbn is None:
        raise HTTPException(400, "ISBN 校验失败，请检查号码和版次。")
    values["isbn"] = isbn
    return values


def _pending(db, wid):
    row = db.execute("SELECT * FROM wishlist WHERE id=?", (wid,)).fetchone()
    if not row:
        raise HTTPException(404, "未找到这项心愿。")
    if row["fulfilled_at"] is not None:
        raise HTTPException(409, "已达成的心愿已经归档。")
    return row


def save_wish(store, value, wid=None):
    fields = _input(value)
    key = _key(fields)
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        if wid is not None:
            _pending(db, wid)
        else:
            candidates = _candidates(db, {key})[key]
            if candidates:
                raise HTTPException(409, "书库中已有符合条件的图书。若要找另一版，请填写对应 ISBN 或作者。")
        for pending in db.execute("SELECT id,title,author,isbn FROM wishlist WHERE fulfilled_at IS NULL"):
            pending_key = _key(pending)
            if pending["id"] != wid and (key[0] == pending_key[0] if key[0] else key == pending_key):
                raise HTTPException(409, "这本书已在待达成的心愿单中。")
        if wid is None:
            wid = uid()
            db.execute("INSERT INTO wishlist(id,title,author,isbn,note,created) VALUES(?,?,?,?,?,?)",
                       (wid, *fields.values(), now()))
        else:
            db.execute("UPDATE wishlist SET title=?,author=?,isbn=?,note=? WHERE id=?", (*fields.values(), wid))
            reconcile_wishlist(db)
        return _row(db.execute(_VIEW + " WHERE w.id=?", (wid,)).fetchone())


def delete_wish(store, wid):
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        _pending(db, wid)
        db.execute("DELETE FROM wishlist WHERE id=?", (wid,))
    return {"ok": True}


def add_wishlist_routes(router: APIRouter, store, library=None):
    if library is None:
        @router.get("/api/wishlist")
        def all_wishes(): return list_wishes(store)

        @router.post("/api/wishlist", status_code=201)
        def add_wish(body: dict): return save_wish(store, body)

        @router.patch("/api/wishlist/{wid}")
        def edit_wish(wid: str, body: dict): return save_wish(store, body, wid)

        @router.delete("/api/wishlist/{wid}")
        def remove_wish(wid: str): return delete_wish(store, wid)
    else:
        @router.get("/wishlist")
        def mobile_wishes(): return {"library": library, **list_wishes(store)}

        @router.post("/wishlist")
        def change_mobile_wish(body: dict):
            if body.get("library") != library:
                raise HTTPException(409, "手机连接的书库已切换，请重新打开。")
            action, wid, fields = body.get("action"), body.get("id"), body.get("data")
            if action == "add" and isinstance(fields, dict):
                save_wish(store, fields)
            elif isinstance(wid, str) and re.fullmatch(r"[a-f0-9]{32}", wid):
                if action == "edit" and isinstance(fields, dict):
                    save_wish(store, fields, wid)
                elif action == "delete":
                    delete_wish(store, wid)
                else:
                    raise HTTPException(400, "心愿单操作不正确。")
            else:
                raise HTTPException(400, "心愿单操作不正确。")
            return {"library": library, **list_wishes(store)}
