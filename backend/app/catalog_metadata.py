"""Validation for book metadata entered by the reader."""
import json
import re
import unicodedata

from fastapi import HTTPException

BOOK_TEXT_COLUMNS = {"isbn": 13, "series": 240, "description": 4000}
EDITABLE_BOOK_FIELDS = {"title", "author", "publisher", "year", "print_pages", "tags", "favorite", "status", *BOOK_TEXT_COLUMNS}
CATALOG_EDITOR_FIELDS = EDITABLE_BOOK_FIELDS - {"favorite", "status"}


def isbn_value(value):
    if not isinstance(value, str):
        return None
    code = re.sub(r"[\s\-‐–—]", "", unicodedata.normalize("NFKC", value)).upper()
    if not code:
        return ""
    if re.fullmatch(r"[0-9]{9}[0-9X]", code):
        return code if sum((10 - i) * (10 if ch == "X" else int(ch)) for i, ch in enumerate(code)) % 11 == 0 else None
    if re.fullmatch(r"97[89][0-9]{10}", code):
        return code if sum((1 if i % 2 == 0 else 3) * int(ch) for i, ch in enumerate(code)) % 10 == 0 else None
    return None


def manual_metadata(fields):
    for key, limit in BOOK_TEXT_COLUMNS.items():
        if key not in fields:
            continue
        value = fields[key]
        if not isinstance(value, str):
            raise HTTPException(400, "图书资料格式无效")
        value = value.strip()
        if key == "isbn":
            value = isbn_value(value)
            if value is None:
                raise HTTPException(400, "ISBN 校验失败，请检查号码和版次。")
        if len(value) > limit:
            raise HTTPException(400, f"图书资料最多允许 {limit} 个字符")
        fields[key] = value
    return fields


def validated_metadata(fields):
    fields = manual_metadata(dict(fields))
    for key in ("title", "author", "publisher"):
        if key in fields:
            value = fields[key]
            if not isinstance(value, str) or (key == "title" and not value.strip()):
                raise HTTPException(400, "书名不能为空或图书资料格式无效")
            fields[key] = value.strip()
    if "status" in fields and fields["status"] not in ("to_read", "reading", "finished"):
        raise HTTPException(400, "阅读状态无效")
    for key, upper in (("year", 9999), ("print_pages", 100000)):
        if key in fields and fields[key] is not None and (type(fields[key]) is not int or not 1 <= fields[key] <= upper):
            raise HTTPException(400, "年份或页数无效")
    if "tags" in fields:
        tags = fields["tags"]
        if not isinstance(tags, list) or len(tags) > 100 or any(not isinstance(tag, str) or len(tag) > 120 for tag in tags):
            raise HTTPException(400, "标签格式无效")
        fields["tags"] = json.dumps(list(dict.fromkeys(t.strip() for t in tags if t.strip())), ensure_ascii=False)
    return fields
