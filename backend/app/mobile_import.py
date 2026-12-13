"""Resumable, one-way file transfers from a paired mobile library."""
import base64
import binascii
from pathlib import Path
import sqlite3
import threading
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .library import import_file, sha
from .storage import uid

MAX_BOOK = 300 * 1024 * 1024
MAX_CHUNK = 192 * 1024
FORMATS = {".txt", ".md", ".markdown", ".pdf", ".epub"}


class Transfer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    library: str = Field(pattern=r"^[a-f0-9]{32}$")
    digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    filename: str = Field(min_length=1, max_length=255)
    size: int = Field(strict=True, gt=0, le=MAX_BOOK)
    action: Literal["start", "chunk", "finish"]
    offset: int | None = Field(default=None, strict=True, ge=0, le=MAX_BOOK)
    data: str | None = Field(default=None, max_length=MAX_CHUNK * 4 // 3)


def handler(store, library, roots):
    directory = store.root / "mobile-incoming"
    guard = threading.Lock()

    def existing(digest, outcome="existing"):
        row = store.one("""SELECT v.id,v.book_id,b.status FROM versions v JOIN books b ON v.book_id=b.id
            WHERE v.hash=?""", (digest,))
        return {"outcome": outcome, "book": row["book_id"], "version": row["id"], "status": row["status"]} if row else None

    def transfer(body: Transfer):
        if body.library != library:
            raise HTTPException(409, "此设备绑定的书库与当前 NAS 不同")
        filename = Path(body.filename.replace("\\", "/")).name
        suffix = Path(filename).suffix.lower()
        if suffix not in FORMATS:
            raise HTTPException(415, "支持 PDF、EPUB、TXT 和 Markdown")
        with guard:
            directory.mkdir(exist_ok=True)
            partial = directory / (body.digest + ".part")
            hit = existing(body.digest)
            if hit:
                partial.unlink(missing_ok=True)
                return hit
            offset = partial.stat().st_size if partial.is_file() else 0
            if offset > body.size:
                raise HTTPException(409, "待传文件大小与已有分片不匹配")
            if body.action == "start":
                return {"outcome": "pending", "offset": offset}
            if body.action == "chunk":
                if body.offset is None or body.data is None:
                    raise HTTPException(422, "缺少文件分片")
                try:
                    data = base64.b64decode(body.data, validate=True)
                except (ValueError, binascii.Error):
                    raise HTTPException(422, "分片内容无效")
                if not data or len(data) > MAX_CHUNK or body.offset + len(data) > body.size:
                    raise HTTPException(422, "分片大小无效")
                if body.offset != offset:
                    # The prior response may have been lost. Tell the phone the durable offset.
                    return {"outcome": "pending", "offset": offset}
                with partial.open("ab") as stream:
                    stream.write(data)
                return {"outcome": "pending", "offset": offset + len(data)}
            if offset != body.size or not partial.is_file():
                return {"outcome": "pending", "offset": offset}
            if sha(partial) != body.digest:
                partial.unlink()
                raise HTTPException(422, "文件校验失败，请重试同步")
            target = store.root / "uploads" / (uid() + suffix)
            partial.replace(target)
            try:
                try:
                    book = import_file(store, target, roots, original_name=filename)
                except sqlite3.IntegrityError:
                    # A directory scan or a manual upload may have registered it in parallel.
                    hit = existing(body.digest)
                    if hit:
                        return hit
                    raise
                if not book:
                    raise HTTPException(422, "NAS 无法导入此图书")
                return existing(body.digest, "added")
            finally:
                if not store.one("SELECT id FROM versions WHERE path=?", (str(target),)):
                    target.unlink(missing_ok=True)

    return transfer
