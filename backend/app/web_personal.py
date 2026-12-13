"""User-owned reading data for the public web edition.

No route in this module reads or writes the legacy personal-data tables. Public
book metadata is only consulted to validate visibility and references.
"""
from calendar import monthrange
from datetime import date, datetime, time as local_time, timedelta
import json
import time
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException, Query, Request, Response

from .preferences import validated_preferences
from .statistics import dt, summarize
from .storage import now, uid
from . import web_experience
from .web_public import PUBLIC_BOOK_VISIBLE


_GOAL_ZONE = 'Asia/Shanghai'
_GOAL_DAYS = 14
_INTERVAL_VALUE = "CASE WHEN json_valid(p.value) THEN p.value ELSE '{}' END"
_GOAL_INTERVALS = f"""
    FROM web_personal p JOIN books ON books.id=json_extract({_INTERVAL_VALUE}, '$.book_id')
    WHERE p.user_id=? AND p.kind='interval'
"""


def _goal_visibility(user):
    return '' if user['role'] == 'admin' else ' AND (' + PUBLIC_BOOK_VISIBLE + ')'


def _goal_intervals(db, user, start, window_end):
    """Fetch the signed-in user's visible reading intervals overlapping the window."""
    rows = db.execute(f"""
        SELECT {_INTERVAL_VALUE} AS value {_GOAL_INTERVALS}
           AND julianday(json_extract({_INTERVAL_VALUE}, '$.end'))>julianday(?)
           AND julianday(json_extract({_INTERVAL_VALUE}, '$.start'))<julianday(?)
    """ + _goal_visibility(user), (user['id'], start.isoformat(), window_end.isoformat()))
    for row in rows:
        value = json.loads(row['value'])
        try:
            begin, stop = dt(value['start']), dt(value['end'])
        except (KeyError, TypeError, ValueError, AttributeError, OverflowError):
            continue
        if begin < stop:
            yield {'book_id': value['book_id'], 'start': begin.isoformat(), 'end': min(stop, window_end).isoformat(),
                   'sequence': value['sequence'] if type(value.get('sequence')) is int else 0}


def _get(db, user_id, kind, key, default=None):
    row = db.execute("SELECT value FROM web_personal WHERE user_id=? AND kind=? AND key=?", (user_id, kind, key)).fetchone()
    if row is None:
        return default
    try:
        return json.loads(row["value"])
    except (ValueError, TypeError):
        return default


def _put(db, user_id, kind, key, value, updated=None):
    db.execute("INSERT INTO web_personal(user_id,kind,key,value,updated) VALUES(?,?,?,?,?) ON CONFLICT(user_id,kind,key) DO UPDATE SET value=excluded.value,updated=excluded.updated", (user_id, kind, key, json.dumps(value, ensure_ascii=False), updated or now()))


def get_personal(store, user_id, kind, key, default=None):
    """Catalog integration: deserialize a single record owned by this user."""
    with store.db() as db:
        return _get(db, user_id, kind, key, default)


def save_personal(store, user_id, kind, key, value):
    with store.db() as db:
        _put(db, user_id, kind, key, value)
    return value


def _list(db, user_id, kind):
    values = []
    for row in db.execute("SELECT value FROM web_personal WHERE user_id=? AND kind=? ORDER BY rowid", (user_id, kind)):
        try:
            value = json.loads(row["value"])
        except (ValueError, TypeError):
            continue
        if isinstance(value, dict):
            values.append(value)
    return values


def _ids(value, detail="图书列表无效", maximum=None):
    if not isinstance(value, list) or any(not isinstance(item, str) or not item for item in value) or (maximum is not None and len(value) > maximum):
        raise HTTPException(400, detail)
    return value


def _unique_ids(value, detail="排序无效"):
    value = _ids(value, detail)
    if len(value) != len(set(value)):
        raise HTTPException(400, detail)
    return value


def _name(value):
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= 100:
        raise HTTPException(400, "请填写1至100个字符的书单名称")
    return value.strip()


def install_personal_routes(app, store, roots=()):
    # Lazy catalog import keeps catalog presentation free to use get_personal.
    from .web_accounts import require_user

    def book(user, bid):
        from .web_catalog import authorized_book
        if not isinstance(bid, str) or not bid:
            raise HTTPException(404, "图书不存在或尚未发布")
        return authorized_book(store, user, bid)

    def version(user, vid, bid=None):
        v = store.one("SELECT * FROM versions WHERE id=?", (vid,)) if isinstance(vid, str) else None
        if not v or not v["available"] or (bid is not None and v["book_id"] != bid):
            raise HTTPException(404, "阅读版本不存在或暂不可用")
        book(user, v["book_id"])
        return v

    def visible(user, bid):
        try:
            book(user, bid)
            return True
        except HTTPException as error:
            if error.status_code != 404:
                raise
            return False

    def valid_note(user, n):
        book(user, n["book_id"])
        if n.get("version_id"):
            version(user, n["version_id"], n["book_id"])

    def visible_note(user, n):
        try:
            valid_note(user, n)
            return True
        except HTTPException as error:
            if error.status_code != 404:
                raise
            return False

    def own(db, user, kind, key, detail):
        value = _get(db, user["id"], kind, key)
        if not value:
            raise HTTPException(404, detail)
        return value

    def render_shelf(user, value):
        return {**value, "book_ids": [bid for bid in value["book_ids"] if visible(user, bid)]}

    def replace_visible_members(user, original, ordered):
        """Keep hidden members private and in place while reordering visible ones."""
        replacement = iter(ordered)
        return [next(replacement) if visible(user, bid) else bid for bid in original]

    def ordered_shelves(db, user):
        values = _list(db, user["id"], "shelf")
        order = _get(db, user["id"], "shelf_order", "order", [])
        ranks = {sid: index for index, sid in enumerate(order)}
        return sorted(values, key=lambda value: ranks.get(value["id"], len(ranks)))

    def validate_books(user, ids):
        for bid in ids:
            book(user, bid)

    def require_complete_access(user, bid):
        from .web_catalog import book_access
        if not book_access(store, user, bid)["can_read_full"]:
            raise HTTPException(403, "试读记录不能将整本图书标为已读，请先开通完整阅读权限")

    @app.get("/api/notes")
    def notes(request: Request, book_id: str | None = None):
        user = require_user(store, request)
        if book_id is not None:
            book(user, book_id)
        with store.db() as db:
            values = _list(db, user["id"], "note")
        return sorted((n for n in values if (book_id is None or n["book_id"] == book_id) and visible_note(user, n)), key=lambda n: n["updated"], reverse=True)

    @app.post("/api/notes")
    def add_note(body: dict, request: Request):
        user = require_user(store, request)
        bid = body.get("book_id")
        book(user, bid)
        vid = body.get("version_id")
        if vid is not None:
            version(user, vid, bid)
        kind = body.get("kind", "annotation")
        if kind not in ("annotation", "highlight", "bookmark", "book", "region"):
            raise HTTPException(400, "记录类型无效")
        if not isinstance(body.get("anchor", {}), dict) or type(body.get("page", 1)) is not int or body.get("page", 1) < 1:
            raise HTTPException(400, "记录位置无效")
        for key in ("quote", "note", "color"):
            if key in body and not isinstance(body[key], str):
                raise HTTPException(400, "记录内容无效")
        stamp = now()
        value = {"id": uid(), "book_id": bid, "version_id": vid, "kind": kind,
                 "quote": body.get("quote", "")[:30000], "note": body.get("note", "")[:100000],
                 "page": body.get("page", 1), "anchor": body.get("anchor", {}),
                 "color": body.get("color", "yellow")[:100], "important": body.get("important") is True,
                 "revision": 1, "created": stamp, "updated": stamp}
        save_personal(store, user["id"], "note", value["id"], value)
        return value

    @app.patch("/api/notes/{nid}")
    def edit_note(nid: str, body: dict, request: Request):
        user = require_user(store, request)
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            value = own(db, user, "note", nid, "记录不存在")
            valid_note(user, value)
            patch = {key: body[key] for key in ("note", "color", "important") if key in body}
            if not patch:
                return value
            if type(body.get("revision")) is not int or body["revision"] != value["revision"]:
                raise HTTPException(409, "记录已在其他设备修改；请复制当前内容并刷新后合并")
            if any(not isinstance(patch[key], str) for key in ("note", "color") if key in patch) or ("important" in patch and type(patch["important"]) is not bool):
                raise HTTPException(400, "记录内容无效")
            if "note" in patch:
                patch["note"] = patch["note"][:100000]
            if "color" in patch:
                patch["color"] = patch["color"][:100]
            value = {**value, **patch, "revision": value["revision"] + 1, "updated": now()}
            _put(db, user["id"], "note", nid, value)
        return value

    @app.delete("/api/notes/{nid}")
    def delete_note(nid: str, request: Request):
        user = require_user(store, request)
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            value = own(db, user, "note", nid, "记录不存在")
            valid_note(user, value)
            db.execute("DELETE FROM web_personal WHERE user_id=? AND kind='note' AND key=?", (user["id"], nid))
        return {"ok": True}

    @app.get("/api/progress/{vid}")
    def progress(vid: str, request: Request):
        user = require_user(store, request)
        version(user, vid)
        return get_personal(store, user["id"], "progress", vid, {}).get("position", {})

    @app.put("/api/progress/{vid}")
    def save_progress(vid: str, body: dict, request: Request):
        user = require_user(store, request)
        v = version(user, vid)
        completed, restart = body.get("completed") is True, body.get("restart") is True
        if completed and restart:
            raise HTTPException(422, "无法同时重新阅读和标为已读")
        if completed:
            require_complete_access(user, v["book_id"])
        position = {key: value for key, value in body.items() if key not in ("completed", "restart")}
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            stamp = now()
            state = {"favorite": False, "status": "to_read", **_get(db, user["id"], "book_state", v["book_id"], {})}
            if completed:
                state["status"] = "finished"
            elif restart or state["status"] == "to_read":
                state["status"] = "reading"
            _put(db, user["id"], "progress", vid, {"version_id": vid, "position": position, "updated": stamp}, stamp)
            _put(db, user["id"], "book_state", v["book_id"], state, stamp)
        return position

    @app.patch("/api/books/{bid}/state")
    def save_book_state(bid: str, body: dict, request: Request):
        user = require_user(store, request)
        book(user, bid)
        flags = ("favorite", "read_later")
        if (set(body) - {*flags, "status"} or any(key in body and type(body[key]) is not bool for key in flags)
                or ("status" in body and body["status"] not in ("to_read", "reading", "finished"))):
            raise HTTPException(400, "收藏、稍后读或阅读状态无效")
        if body.get("status") == "finished":
            require_complete_access(user, bid)
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            value = {"favorite": False, "status": "to_read", "read_later_at": None,
                     **_get(db, user["id"], "book_state", bid, {})}
            for key in ("favorite", "status"):
                if key in body:
                    value[key] = body[key]
            if "read_later" in body:
                value["read_later_at"] = (value.get("read_later_at") or now()) if body["read_later"] else None
            _put(db, user["id"], "book_state", bid, value)
        response = {key: value[key] for key in ("favorite", "status")}
        if "read_later" in body:
            response["read_later_at"] = value["read_later_at"]
        return response

    @app.get("/api/preferences")
    def preferences(request: Request):
        user = require_user(store, request)
        return validated_preferences(get_personal(store, user["id"], "preferences", "reader", {}), strict=False)

    @app.patch("/api/preferences")
    def save_preferences(body: dict, request: Request):
        user = require_user(store, request)
        try:
            patch = validated_preferences(body)
        except ValueError as error:
            raise HTTPException(400, str(error))
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            value = {**validated_preferences(_get(db, user["id"], "preferences", "reader", {}), strict=False), **patch}
            _put(db, user["id"], "preferences", "reader", value)
        return value

    @app.get("/api/shelves")
    def shelves(request: Request):
        user = require_user(store, request)
        with store.db() as db:
            return [render_shelf(user, s) for s in ordered_shelves(db, user)]

    @app.post("/api/shelves")
    def add_shelf(body: dict, request: Request):
        user = require_user(store, request)
        name = _name(body.get("name"))
        ids = list(dict.fromkeys(_ids(body.get("book_ids", []), maximum=500)))
        validate_books(user, ids)
        value = {"id": uid(), "name": name, "book_ids": ids}
        save_personal(store, user["id"], "shelf", value["id"], value)
        return value

    @app.put("/api/shelves/order")
    def reorder_shelves(body: dict, request: Request):
        user = require_user(store, request)
        ids = _unique_ids(body.get("ids"), "书单排序无效")
        expected = _unique_ids(body.get("expected_ids"), "书单排序无效")
        if set(ids) != set(expected):
            raise HTTPException(400, "排序必须包含全部书单，且不能重复")
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            if expected != [s["id"] for s in ordered_shelves(db, user)]:
                raise HTTPException(409, "书单已更新，已重新载入，请再次排序")
            _put(db, user["id"], "shelf_order", "order", ids)
            return [render_shelf(user, s) for s in ordered_shelves(db, user)]

    @app.patch("/api/shelves/{sid}/name")
    def rename_shelf(sid: str, body: dict, request: Request):
        user = require_user(store, request)
        name = _name(body.get("name"))
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            value = own(db, user, "shelf", sid, "书单不存在")
            value["name"] = name
            _put(db, user["id"], "shelf", sid, value)
        return render_shelf(user, value)

    @app.put("/api/shelves/{sid}")
    def change_shelf(sid: str, body: dict, request: Request):
        user = require_user(store, request)
        name = _name(body.get("name"))
        ids = _unique_ids(body.get("book_ids"), "书单内容无效")
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            value = own(db, user, "shelf", sid, "书单不存在")
            if set(ids) != set(render_shelf(user, value)["book_ids"]):
                raise HTTPException(409, "书单内容已更新，请刷新后重试；新增图书请使用加入书单操作")
            validate_books(user, ids)
            value.update(name=name, book_ids=replace_visible_members(user, value["book_ids"], ids))
            _put(db, user["id"], "shelf", sid, value)
        return {"ok": True}

    @app.put("/api/shelves/{sid}/books/order")
    def reorder_shelf_books(sid: str, body: dict, request: Request):
        user = require_user(store, request)
        ids = _unique_ids(body.get("book_ids"), "书单顺序无效")
        expected = _unique_ids(body.get("expected_ids"), "书单顺序无效")
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            value = own(db, user, "shelf", sid, "书单不存在")
            visible_ids = render_shelf(user, value)["book_ids"]
            if expected != visible_ids or set(ids) != set(visible_ids):
                raise HTTPException(409, "书单成员或顺序已更新，请载入最新顺序后再编辑。")
            validate_books(user, ids)
            value["book_ids"] = replace_visible_members(user, value["book_ids"], ids)
            _put(db, user["id"], "shelf", sid, value)
        return render_shelf(user, value)

    @app.post("/api/shelves/{sid}/move")
    def move_shelf_book(sid: str, body: dict, request: Request):
        user = require_user(store, request)
        bid, direction = body.get("book_id"), body.get("direction")
        if not isinstance(bid, str) or type(direction) is not int or direction not in (-1, 1):
            raise HTTPException(400, "排序操作无效")
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            value = own(db, user, "shelf", sid, "书单不存在")
            ids = render_shelf(user, value)["book_ids"]
            if bid not in ids:
                raise HTTPException(404, "图书已不在此书单中，请刷新后重试")
            validate_books(user, ids)
            index = ids.index(bid)
            target = index + direction
            if 0 <= target < len(ids):
                ids[index], ids[target] = ids[target], ids[index]
                value["book_ids"] = replace_visible_members(user, value["book_ids"], ids)
                _put(db, user["id"], "shelf", sid, value)
        return render_shelf(user, value)

    @app.post("/api/shelves/{sid}/books")
    def add_shelf_books(sid: str, body: dict, request: Request):
        user = require_user(store, request)
        ids = _ids(body.get("book_ids"), "请选择1至500本图书", maximum=500)
        if not ids:
            raise HTTPException(400, "请选择1至500本图书")
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            value = own(db, user, "shelf", sid, "书单不存在")
            validate_books(user, ids)
            value["book_ids"] = list(dict.fromkeys([*value["book_ids"], *ids]))
            _put(db, user["id"], "shelf", sid, value)
        return render_shelf(user, value)

    @app.delete("/api/shelves/{sid}")
    def delete_shelf(sid: str, request: Request):
        user = require_user(store, request)
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            own(db, user, "shelf", sid, "书单不存在")
            db.execute("DELETE FROM web_personal WHERE user_id=? AND kind='shelf' AND key=?", (user["id"], sid))
        return {"ok": True}

    @app.post("/api/activity")
    def activity(body: dict, request: Request):
        user = require_user(store, request)
        v = version(user, body.get("version_id"), body.get("book_id"))
        if not isinstance(body.get("id"), str) or not 1 <= len(body["id"]) <= 200 or body.get("book_id") != v["book_id"]:
            raise HTTPException(400, "阅读记录无效")
        try:
            start, end = dt(body["start"]), dt(body["end"])
            seconds = (end - start).total_seconds()
            if not 0 < seconds <= 35 or end.timestamp() > time.time() + 300:
                raise ValueError()
            candidates = body.get("exposures", [])
            if not isinstance(candidates, list):
                raise ValueError()
            candidates = candidates[:100]
            if body.get("words") and body.get("anchor"):
                candidates = [*candidates, {"anchor": body["anchor"], "words": body["words"]}]
            entries = []
            for entry in candidates:
                if not isinstance(entry, dict):
                    raise ValueError()
                words = max(0, min(1000, int(entry.get("words", 0))))
                if words and entry.get("anchor"):
                    anchor = str(entry["anchor"])[:1000]
                    entries.append({"version_id": v["id"], "anchor": anchor, "book_id": v["book_id"], "words": words, "first_at": end.isoformat()})
        except (ValueError, TypeError, KeyError, AttributeError, OverflowError):
            raise HTTPException(400, "阅读时段应为0至35秒，时间与字数格式须有效，且不能在未来")
        earned = None
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            if _get(db, user["id"], "interval", body["id"]) is None:
                _put(db, user["id"], "interval", body["id"], {"id": body["id"], "book_id": v["book_id"], "version_id": v["id"], "start": start.isoformat(), "end": end.isoformat(), "sequence": time.time_ns()})
                if not v.get("error") and db.execute("SELECT 1 FROM books WHERE id=? AND (" + PUBLIC_BOOK_VISIBLE + ")",
                                                    (v["book_id"],)).fetchone():
                    earned = web_experience.record_reading(db, user["id"], start, end, web_experience.clock())
            for entry in entries:
                key = json.dumps([v["id"], entry["anchor"]], ensure_ascii=False)
                if _get(db, user["id"], "exposure", key) is None:
                    _put(db, user["id"], "exposure", key, entry)
        return {"ok": True, **({"experience": earned} if earned else {})}

    @app.get("/api/statistics")
    def statistics(request: Request, start: str | None = None, end: str | None = None, book_id: str | None = None, tz: str = "Asia/Shanghai"):
        user = require_user(store, request)
        if book_id is not None:
            book(user, book_id)
        end = end or date.today().isoformat()
        start = start or (date.today() - timedelta(days=29)).isoformat()
        try:
            if (date.fromisoformat(end) - date.fromisoformat(start)).days not in range(3661):
                raise ValueError()
            with store.db() as db:
                intervals = _list(db, user["id"], "interval")
                exposures = _list(db, user["id"], "exposure")
            intervals = [r for r in intervals if (book_id is None or r["book_id"] == book_id) and visible(user, r["book_id"])]
            exposures = [r for r in exposures if (book_id is None or r["book_id"] == book_id) and visible(user, r["book_id"])]
            data = summarize(intervals, exposures, start, end, tz)
        except (ValueError, KeyError, TypeError, OverflowError, ZoneInfoNotFoundError):
            raise HTTPException(400, "日期或时区无效，单次查询最多十年")
        visible_books = [b for b in store.rows("SELECT id,title FROM books") if visible(user, b["id"])]
        data["titles"] = {b["id"]: b["title"] for b in visible_books}
        data["coverage"] = [r for r in store.rows("SELECT book_id,sum(text_pages) text_pages,sum(pages) pages FROM versions WHERE book_id IS NOT NULL GROUP BY book_id") if r["book_id"] in data["titles"]]
        data["updated"] = now()
        return data

    @app.get("/api/me/reading-goal")
    def reading_goal(request: Request):
        user = require_user(store, request)
        clock = dt(now())
        zone = ZoneInfo(_GOAL_ZONE)
        today = clock.astimezone(zone).date()
        start = today - timedelta(days=_GOAL_DAYS - 1)
        with store.db() as db:
            db.execute("BEGIN")
            setting = _get(db, user['id'], 'reading_goal', 'daily_minutes')
            intervals = list(_goal_intervals(db, user, datetime.combine(start, local_time.min, zone), clock))
        daily = summarize(intervals, (), start.isoformat(), today.isoformat(), _GOAL_ZONE)['daily']
        return {'today': today.isoformat(), 'timezone': _GOAL_ZONE, 'daily_goal_minutes': setting, 'daily': daily}

    @app.get("/api/me/reading-goal/calendar")
    def reading_calendar(request: Request, response: Response,
                         month: str | None = Query(None, pattern=r'^[0-9]{4}-(0[1-9]|1[0-2])$')):
        user = require_user(store, request)
        clock, zone = dt(now()), ZoneInfo(_GOAL_ZONE)
        today = clock.astimezone(zone).date()
        try:
            first = date.fromisoformat(month+'-01') if month else today.replace(day=1)
        except ValueError:
            raise HTTPException(422, '无效月份') from None
        if first > today:
            raise HTTPException(422, '不能查看未来月份')
        last = first.replace(day=monthrange(first.year, first.month)[1])
        end = min(last, today)
        start = datetime.combine(first, local_time.min, zone)
        stop = datetime.combine(end+timedelta(days=1), local_time.min, zone) if end < today else clock
        with store.db() as db:
            db.execute("BEGIN")
            intervals = list(_goal_intervals(db, user, start, stop))
            earlier = db.execute(f"""
                SELECT 1 {_GOAL_INTERVALS}
                  AND julianday(json_extract({_INTERVAL_VALUE}, '$.start'))<julianday(?)
                  AND julianday(json_extract({_INTERVAL_VALUE}, '$.end'))>julianday(json_extract({_INTERVAL_VALUE}, '$.start'))
            """ + _goal_visibility(user) + " LIMIT 1", (user['id'], start.isoformat())).fetchone()
        response.headers['Cache-Control'] = 'no-store'
        return {
            'month': first.isoformat()[:7], 'today': today.isoformat(), 'days_in_month': last.day,
            'previous_month': (first-timedelta(days=1)).isoformat()[:7] if earlier and first > date.min else None,
            'next_month': (last+timedelta(days=1)).isoformat()[:7] if last < today else None,
            'daily': summarize(intervals, (), first.isoformat(), end.isoformat(), _GOAL_ZONE)['daily'],
        }

    @app.patch("/api/me/reading-goal")
    def save_reading_goal(body: dict, request: Request):
        user = require_user(store, request)
        value = body.get('daily_goal_minutes')
        if set(body) != {'daily_goal_minutes'} or (value is not None and (type(value) is not int or not 5 <= value <= 180)):
            raise HTTPException(422, '请输入 5 至 180 分钟的整数，或关闭阅读目标')
        return {'daily_goal_minutes': save_personal(store, user['id'], 'reading_goal', 'daily_minutes', value)}
