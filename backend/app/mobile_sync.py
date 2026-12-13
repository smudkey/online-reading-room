"""Transactions for retriable offline reading operations."""
import hashlib
import json
import math
import re
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .covers import add_cover_routes
from .storage import now, unpack, uid

ID = r"^[0-9a-f]{32}$"
PROGRESS_FIELDS = {"section", "mode", "scroll", "cfi", "fraction", "textAnchor", "completed", "restart"}
NOTE_KINDS = {"annotation", "highlight", "bookmark", "book", "region"}


class Operation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=ID)
    library: str = Field(pattern=ID)
    version: str = Field(pattern=ID)
    kind: Literal["note", "note-edit", "progress"]
    value: dict
    base: str | None = Field(default=None, max_length=80)


def _anchor(value, limit=12000):
    if not isinstance(value, dict):
        raise HTTPException(422, "阅读位置格式无效")
    try:
        raw = json.dumps(value, ensure_ascii=False, allow_nan=False)
    except (ValueError, RecursionError):
        raise HTTPException(422, "阅读位置格式无效")
    if len(raw.encode()) > limit:
        raise HTTPException(422, "阅读位置过长")
    return raw


def _integer(value, maximum):
    return type(value) is int and 0 <= value <= maximum


def _finite(value, maximum):
    return type(value) in (float, int) and 0 <= value <= maximum and math.isfinite(value)


def _position(value):
    if set(value) - PROGRESS_FIELDS or not _integer(value.get("section"), 1_000_000):
        raise HTTPException(422, "阅读进度无效")
    if ("mode" in value and value["mode"] not in ("original", "text", "epub")
            or "fraction" in value and not _finite(value["fraction"], 1)
            or "scroll" in value and not _finite(value["scroll"], 1_000_000_000)
            or "cfi" in value and (not isinstance(value["cfi"], str) or len(value["cfi"]) > 4000)
            or any(key in value and type(value[key]) is not bool for key in ("completed", "restart"))
            or value.get("completed") and value.get("restart")):
        raise HTTPException(422, "阅读进度无效")
    if "textAnchor" in value:
        _anchor(value["textAnchor"])
    return _anchor({k: v for k, v in value.items() if k not in ("completed", "restart")})


def _version(d, version):
    if not re.fullmatch(ID, version):
        raise HTTPException(404, "图书版本不存在")
    v = d.execute("""SELECT v.book_id,b.status FROM versions v JOIN books b ON v.book_id=b.id
        WHERE v.id=? AND NOT EXISTS(SELECT 1 FROM removed_books WHERE book_id=b.id)""", (version,)).fetchone()
    if not v:
        raise HTTPException(404, "图书已移出或版本不存在")
    return v


def _progress(d, version):
    return unpack(d.execute("SELECT position,updated FROM progress WHERE version_id=?", (version,)).fetchone())


def routes(store, roots=()):
    router = APIRouter(prefix="/api/mobile")
    with store.db() as d:
        d.execute("CREATE TABLE IF NOT EXISTS mobile_state(key TEXT PRIMARY KEY,value TEXT NOT NULL)")
        d.execute("CREATE TABLE IF NOT EXISTS mobile_operations(id TEXT PRIMARY KEY,digest TEXT NOT NULL,result TEXT NOT NULL)")
        d.execute("INSERT OR IGNORE INTO mobile_state VALUES('library',?)", (uid(),))
        library = d.execute("SELECT value FROM mobile_state WHERE key='library'").fetchone()[0]

    add_cover_routes(router, store, roots, library=library)
    from .wishlist import add_wishlist_routes
    add_wishlist_routes(router, store, library)

    @router.get("/identity")
    def identity():
        return {"library": library, "protocol": 1, "capabilities": ["note-edits", "book-import", "pdf-text", "book-covers", "wishlist"]}

    @router.get("/state/{version}")
    def state(version: str):
        with store.db() as d:
            d.execute("BEGIN")
            book = _version(d, version)
            notes = [unpack(row) for row in d.execute("SELECT * FROM notes WHERE version_id=? OR (book_id=? AND version_id IS NULL) ORDER BY updated DESC", (version, book["book_id"]))]
            return {"library": library, "status": book["status"], "progress": _progress(d, version), "notes": notes}

    @router.post("/sync")
    def sync(op: Operation):
        if op.library != library:
            raise HTTPException(409, "此设备绑定的书库与当前 NAS 不同")
        try:
            payload = json.dumps(op.model_dump(), sort_keys=True, ensure_ascii=False, allow_nan=False).encode()
        except (ValueError, RecursionError):
            raise HTTPException(422, "待同步记录格式无效")
        if len(payload) > 400_000:
            raise HTTPException(413, "单条待同步记录太长")
        digest = hashlib.sha256(payload).hexdigest()
        with store.db() as d:
            d.execute("BEGIN IMMEDIATE")
            receipt = d.execute("SELECT digest,result FROM mobile_operations WHERE id=?", (op.id,)).fetchone()
            if receipt:
                if receipt["digest"] != digest:
                    raise HTTPException(409, "已使用的同步编号不能用于其他内容")
                return json.loads(receipt["result"])
            book = _version(d, op.version)
            value = op.value
            timestamp = now()
            if op.kind == "progress":
                position = _position(value)
                previous = _progress(d, op.version)
                if op.base != (previous["updated"] if previous else None):
                    return {"outcome": "conflict", "progress": previous, "status": book["status"]}
                d.execute("INSERT OR REPLACE INTO progress VALUES(?,?,?)", (op.version, position, timestamp))
                status = ("finished" if value.get("completed") is True else "reading"
                          if value.get("restart") is True or book["status"] == "to_read" else book["status"])
                d.execute("UPDATE books SET status=? WHERE id=?", (status, book["book_id"]))
                result = {"outcome": "applied", "progress": _progress(d, op.version), "status": status}
            else:
                kind, note, quote = value.get("kind"), value.get("note", ""), value.get("quote", "")
                page = value.get("page", 1)
                if (not isinstance(kind, str) or kind not in NOTE_KINDS or not isinstance(note, str)
                        or not isinstance(quote, str) or len(note) > 100_000 or len(quote) > 30_000
                        or not _integer(page, 1_000_000) or page < 1
                        or ("important" in value and type(value["important"]) is not bool)):
                    raise HTTPException(422, "待同步笔记格式无效")
                anchor = _anchor(value.get("anchor", {}))
                saved_id = op.id
                previous = None
                copied = False
                if op.kind == "note-edit":
                    target, revision = value.get("target"), value.get("revision")
                    if (not isinstance(target, str) or not re.fullmatch(ID, target) or target == op.id
                            or not _integer(revision, 1_000_000_000) or revision < 1):
                        raise HTTPException(422, "待同步笔记修订号无效")
                    previous = unpack(d.execute("SELECT * FROM notes WHERE id=?", (target,)).fetchone())
                    if previous and (previous["book_id"] != book["book_id"] or previous["version_id"] not in (None, op.version)):
                        raise HTTPException(404, "笔记不属于这个图书版本")
                    if previous and previous["revision"] == revision:
                        d.execute("UPDATE notes SET note=?,revision=revision+1,updated=? WHERE id=?", (note, timestamp, target))
                        saved_id = target
                    else:
                        copied = True
                if saved_id == op.id:
                    important = value.get("important", bool(previous and previous["important"]))
                    d.execute("""INSERT INTO notes(id,book_id,version_id,kind,quote,note,page,anchor,important,created,updated)
                        VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                              (op.id, book["book_id"], op.version, kind, quote, note, page, anchor, important, timestamp, timestamp))
                result = {"outcome": "applied", "note": unpack(d.execute("SELECT * FROM notes WHERE id=?", (saved_id,)).fetchone())}
                if copied:
                    result.update(copied=True, original=previous)
            d.execute("INSERT INTO mobile_operations VALUES(?,?,?)", (op.id, digest, json.dumps(result, ensure_ascii=False)))
            return result

    from .mobile_import import handler
    router.post("/import")(handler(store, library, roots))
    from .pdf_text_sync import handler as pdf_text_handler
    router.post("/pdf-text")(pdf_text_handler(store, library, roots))
    return router
