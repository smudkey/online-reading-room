"""Exchange extracted PDF page text without changing either original file."""
import json
import re
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .library import VersionFileError, version_file

ID = r"^[0-9a-f]{32}$"
Page = Annotated[int, Field(strict=True, ge=1, le=12000)]
MAX_BYTES = 380_000
PAGE_LABEL = re.compile(r"(?:page|p\.?|第)\s*\d+\s*(?:页)?", re.IGNORECASE)


def reusable_text(value):
    text = (value or "").strip()
    if not text or PAGE_LABEL.fullmatch(text):
        return False
    replacements = text.count("\ufffd")
    if not replacements:
        return any(char.isalpha() for char in text) or len(text) >= 24 and sum(char.isdecimal() for char in text) >= 24
    letters = sum(char.isalpha() for char in text)
    useful = letters + sum(char.isdecimal() for char in text)
    return (letters > 0 or useful >= 24) and not (replacements > 2 and replacements > useful / 4)


class PageText(BaseModel):
    model_config = ConfigDict(extra="forbid")
    page: Page
    text: str = Field(min_length=1, max_length=40_000)


class Exchange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["inventory", "pull", "push"]
    library: str = Field(pattern=ID)
    version: str | None = Field(default=None, pattern=ID)
    digest: str = Field(pattern=r"^[0-9a-f]{64}$")
    page_count: Page
    want: list[Page] = Field(default_factory=list, max_length=16)
    changes: list[PageText] = Field(default_factory=list, max_length=8)


def fill_missing_pages(d, version, changes):
    """Keep the first useful text written for each page, even across workers."""
    written = 0
    for page, title, text in changes:
        if not reusable_text(text):
            continue
        previous = d.execute("SELECT text FROM pages WHERE version_id=? AND n=?", (version, page-1)).fetchone()
        if previous is not None and reusable_text(previous["text"]):
            continue
        d.execute("""INSERT INTO pages(version_id,n,title,text) VALUES(?,?,?,?)
            ON CONFLICT(version_id,n) DO UPDATE SET text=excluded.text""", (version, page-1, title, text))
        written += 1
    if written:
        d.execute("""UPDATE versions SET text_pages=(SELECT count(*) FROM pages
            WHERE version_id=? AND length(trim(text, char(9)||char(10)||char(13)||' '))>0) WHERE id=?""", (version, version))
        d.execute("DELETE FROM layouts WHERE version_id=?", (version,))
    return written


def missing_page_ranges(rows, first, last):
    ready = {row["n"]+1 for row in rows if reusable_text(row["text"])}
    ranges = []
    for page in range(first, last+1):
        if page in ready:
            continue
        if ranges and ranges[-1][1]+1 == page:
            ranges[-1][1] = page
        else:
            ranges.append([page, page])
    return ranges


def handler(store, library, roots):
    def exchange(body: Exchange):
        if body.library != library:
            raise HTTPException(409, "书库身份不一致")
        if body.action == "push" and not body.version:
            raise HTTPException(422, "同步正文时需要指定图书版本")
        if any(page > body.page_count for page in [*body.want, *(item.page for item in body.changes)]):
            raise HTTPException(422, "页码超出原文件范围")
        if len(json.dumps(body.model_dump(), ensure_ascii=False).encode("utf-8")) > MAX_BYTES:
            raise HTTPException(413, "本批正文过长")
        version = store.one("""SELECT v.* FROM versions v WHERE v.hash=? AND
            v.format='pdf' AND v.available=1 AND (? IS NULL OR v.id=?) AND
            NOT EXISTS(SELECT 1 FROM removed_books WHERE book_id=v.book_id)""",
                            (body.digest, body.version, body.version))
        if not version:
            raise HTTPException(404, "NAS 上没有匹配的 PDF 原件")
        if version["pages"] != body.page_count:
            raise HTTPException(409, "PDF 原件页数不一致")
        try:
            version_file(store, version, roots, prefer_derived=False)
        except VersionFileError as exc:
            raise HTTPException(exc.status, exc.detail) from exc
        vid = version["id"]
        allowed = set(body.want)
        texts = {}
        if body.action == "push":
            with store.db() as d:
                d.execute("BEGIN IMMEDIATE")
                written = fill_missing_pages(d, vid, ((item.page, f"第 {item.page} 页", item.text) for item in body.changes))
                available = [r["n"]+1 for r in d.execute("SELECT n,text FROM pages WHERE version_id=? ORDER BY n", (vid,))
                             if reusable_text(r["text"])]
            return {"available": available, "written": written}
        query = "SELECT n,text FROM pages WHERE version_id=?"
        args = (vid,)
        if body.action == "pull":
            if not body.want:
                return {"version": vid, "available": [], "texts": []}
            query += " AND n IN (" + ",".join("?" for _ in body.want) + ")"
            args = (vid, *(page-1 for page in body.want))
        available = []
        with store.db() as d:
            for row in d.execute(query + " ORDER BY n", args):
                page = row["n"]+1
                if 1 <= page <= body.page_count and reusable_text(row["text"]):
                    available.append(page)
                    if page in allowed:
                        texts[page] = row["text"]
        return {"version": vid, "available": available, "texts":
                [{"page": page, "text": texts[page]} for page in dict.fromkeys(body.want) if page in texts]}
    return exchange
