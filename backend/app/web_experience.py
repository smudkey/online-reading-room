"""Private reading XP. Award facts are persisted independently of membership."""
from calendar import monthrange
from datetime import date, datetime, time, timedelta, timezone
import json
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import HTTPException, Query, Request, Response

from .web_accounts import require_user


ZONE_NAME = 'Asia/Shanghai'
ZONE = ZoneInfo(ZONE_NAME)
DAILY = ((5, 10), (20, 20), (45, 30))
STREAK = ((3, 15), (7, 40), (14, 80), (30, 160))
ACHIEVEMENTS = {'days': (1, 10, 30, 100), 'minutes': (120, 600, 1500, 3000)}
LEVELS = tuple(
    {'number': number, 'label': label, 'threshold': threshold}
    for number, (label, threshold) in enumerate((
        ('初入书房', 0), ('拾页读者', 60), ('日常读者', 180), ('勤读之人', 420),
        ('深读之人', 800), ('博览读者', 1400), ('书房行家', 2300), ('阅览大家', 3600),
    ), 1)
)
MINUTE_MS = 60_000
QUALIFIED_MS = DAILY[0][0]*MINUTE_MS
DAY_LIMIT_MS = DAILY[-1][0]*MINUTE_MS
DAY_CAP = sum(xp for _, xp in DAILY)
RECEIVE_SECONDS = 120
HISTORY_LIMIT = 12
HistoryKind = Literal['reading', 'streak']


def clock():
    return datetime.now(timezone.utc)


def _merge(windows, start, end):
    merged = []
    for left, right in sorted([*windows, [start, end]]):
        if merged and left <= merged[-1][1]:
            merged[-1][1] = max(right, merged[-1][1])
        else:
            merged.append([left, right])
    return merged


def _award(db, user_id, key, kind, day, goal, xp):
    result = db.execute('''INSERT INTO web_xp_awards(user_id,event_key,kind,day,goal,xp) VALUES(?,?,?,?,?,?)
                           ON CONFLICT(user_id,event_key) DO NOTHING''',
                        (user_id, key, kind, day.isoformat(), goal, xp))
    return xp if result.rowcount else 0


def _total(db, user_id):
    return db.execute('SELECT COALESCE(SUM(xp),0) FROM web_xp_awards WHERE user_id=?', (user_id,)).fetchone()[0]


def _level_index(total):
    return max(i for i, level in enumerate(LEVELS) if total >= level['threshold'])


def _level_roadmap(db, user_id, current_index):
    """Derive unlock evidence from award order, independent of history pagination."""
    roadmap = [{**level, 'earned_on': None, 'earned_from': None} for level in LEVELS]
    if current_index == 0:
        return roadmap
    running_xp, index = 0, 1
    for award in db.execute('SELECT day,kind,goal,xp FROM web_xp_awards WHERE user_id=? ORDER BY id', (user_id,)):
        running_xp += award['xp']
        while index <= current_index and running_xp >= LEVELS[index]['threshold']:
            roadmap[index]['earned_on'] = award['day']
            roadmap[index]['earned_from'] = {'kind': award['kind'], 'goal': award['goal']}
            index += 1
        if index > current_index:
            break
    return roadmap


def _streak_lengths(days, today):
    current = longest = run = 0
    previous = None
    yesterday = today-timedelta(days=1)
    for day in days:
        run = run+1 if previous and day-previous == timedelta(days=1) else 1
        longest = max(longest, run)
        if day in (yesterday, today):
            current = run
        previous = day
    return current, longest


def _qualified_days(db, user_id, today, earliest=None):
    sql = 'SELECT day FROM web_xp_days WHERE user_id=? AND active_ms>=? AND day<=?'
    args = (user_id, QUALIFIED_MS, today.isoformat())
    if earliest:
        sql += ' AND day>=?'
        args += (earliest.isoformat(),)
    return (date.fromisoformat(row['day']) for row in db.execute(sql+' ORDER BY day', args))


def _record_day(db, user_id, day, start, end):
    key = day.isoformat()
    row = db.execute('SELECT windows,active_ms FROM web_xp_days WHERE user_id=? AND day=?', (user_id, key)).fetchone()
    previous = row['active_ms'] if row else 0
    if previous >= DAY_LIMIT_MS:
        return False, 0
    windows = _merge(json.loads(row['windows']) if row else [], start, end)
    active = min(DAY_LIMIT_MS, sum(right-left for left, right in windows))
    if active <= previous:
        return False, 0
    db.execute('''INSERT INTO web_xp_days(user_id,day,active_ms,windows) VALUES(?,?,?,?)
                  ON CONFLICT(user_id,day) DO UPDATE SET active_ms=excluded.active_ms,windows=excluded.windows''',
               (user_id, key, active, json.dumps(windows if active < DAY_LIMIT_MS else [], separators=(',', ':'))))
    earned = sum(_award(db, user_id, f'day:{key}:{minutes}', 'reading', day, minutes, xp)
                 for minutes, xp in DAILY if previous < minutes*MINUTE_MS <= active)
    return previous < QUALIFIED_MS <= active, earned


def record_reading(db, user_id, start, end, received_at):
    """Only live foreground reports can earn XP; overlap counts once per account.

    The caller has accepted the reading activity and holds its write transaction.
    """
    if end > received_at+timedelta(seconds=5):
        return
    begin = max(start, received_at-timedelta(seconds=RECEIVE_SECONDS))
    finish = min(end, received_at)
    if finish-begin < timedelta(seconds=1):
        return
    today = received_at.astimezone(ZONE).date()
    qualified, earned = False, 0
    while begin < finish:
        day = begin.astimezone(ZONE).date()
        midnight = datetime.combine(day+timedelta(days=1), time.min, ZONE)
        border = min(finish, midnight)
        new_day, points = _record_day(db, user_id, day, int(begin.timestamp()*1000), int(border.timestamp()*1000))
        qualified |= new_day
        earned += points
        begin = border
    if qualified:
        # A late report crossing midnight may finish yesterday's streak first.
        days = list(_qualified_days(db, user_id, today, today-timedelta(days=STREAK[-1][0])))
        current, _ = _streak_lengths(days, today)
        for days_needed, xp in STREAK:
            if current >= days_needed:
                earned += _award(db, user_id, f'streak:{days_needed}', 'streak', days[-1], days_needed, xp)
    if earned:
        total = _total(db, user_id)
        level = _level_index(total)
        return {'earned_xp': earned, 'level_up': LEVELS[level] if level > _level_index(total-earned) else None}


def _activity_summary(db, user_id, today):
    qualified = []
    total_ms = 0
    counts = dict.fromkeys(ACHIEVEMENTS, 0)
    milestones = {kind: {} for kind in ACHIEVEMENTS}
    for row in db.execute('''SELECT day,active_ms FROM web_xp_days
                             WHERE user_id=? AND day<=? ORDER BY day''', (user_id, today.isoformat())):
        day, active = row['day'], row['active_ms']
        total_ms += active
        if active >= QUALIFIED_MS:
            qualified.append(date.fromisoformat(day))
        counts = {'days': len(qualified), 'minutes': total_ms//MINUTE_MS}
        for kind, goals in ACHIEVEMENTS.items():
            for goal in goals:
                if counts[kind] < goal:
                    break
                milestones[kind].setdefault(goal, day)
    current, longest = _streak_lengths(qualified, today)
    return {'current': current, 'longest': longest}, [
        {'kind': kind, 'value': counts[kind],
         'milestones': [{'goal': goal, 'earned_on': milestones[kind].get(goal)} for goal in goals]}
        for kind, goals in ACHIEVEMENTS.items()
    ]


def _history(db, user_id, before, kind=None):
    query = 'SELECT id,kind,day,goal,xp FROM web_xp_awards WHERE user_id=?'
    params = (user_id,)
    if kind is not None:
        query += ' AND kind=?'
        params += (kind,)
    if before is not None:
        query += ' AND id<?'
        params += (before,)
    entries = [dict(row) for row in db.execute(query+' ORDER BY id DESC LIMIT ?', (*params, HISTORY_LIMIT+1))]
    return {
        'history': entries[:HISTORY_LIMIT],
        'next_before': entries[HISTORY_LIMIT-1]['id'] if len(entries) > HISTORY_LIMIT else None,
    }


def _calendar(db, user_id, today, first):
    month = first.isoformat()[:7]
    days_in_month = monthrange(first.year, first.month)[1]
    last = first.replace(day=days_in_month)
    span = (user_id, first.isoformat(), min(last, today).isoformat())
    durations = dict(db.execute('''SELECT day,active_ms FROM web_xp_days
                                   WHERE user_id=? AND day BETWEEN ? AND ?''', span))
    awards = {(row['day'], row['kind']): row['xp'] for row in db.execute(
        '''SELECT day,kind,SUM(xp) AS xp FROM web_xp_awards
           WHERE user_id=? AND day BETWEEN ? AND ? GROUP BY day,kind''', span)}
    earliest = db.execute('SELECT MIN(day) FROM web_xp_days WHERE user_id=?', (user_id,)).fetchone()[0]
    days = []
    for number in range(1, days_in_month+1):
        day = first.replace(day=number).isoformat()
        active = durations.get(day, 0)
        days.append({'day': day, 'seconds': active//1000, 'qualified': active >= QUALIFIED_MS,
                     'reading_xp': awards.get((day, 'reading'), 0), 'streak_xp': awards.get((day, 'streak'), 0)})
    return {
        'month': month, 'today': today.isoformat(), 'days': days,
        'previous_month': (first-timedelta(days=1)).isoformat()[:7] if earliest and earliest < first.isoformat() else None,
        'next_month': (last+timedelta(days=1)).isoformat()[:7] if last < today else None,
    }


def overview(db, user_id, today, before):
    total = _total(db, user_id)
    index = _level_index(total)
    streak, achievements = _activity_summary(db, user_id, today)
    week_start = today-timedelta(days=6)
    recent = {row['day']: row['active_ms'] for row in db.execute('''SELECT day,active_ms FROM web_xp_days
               WHERE user_id=? AND day BETWEEN ? AND ?''', (user_id, week_start.isoformat(), today.isoformat()))}
    week = []
    for i in range(7):
        day = (week_start+timedelta(days=i)).isoformat()
        value = recent.get(day, 0)
        week.append({'day': day, 'seconds': value//1000, 'qualified': value >= QUALIFIED_MS})
    today_xp = db.execute('SELECT COALESCE(SUM(xp),0) FROM web_xp_awards WHERE user_id=? AND kind=? AND day=?',
                          (user_id, 'reading', today.isoformat())).fetchone()[0]
    milestones = {row['goal']: row['day'] for row in db.execute(
        "SELECT goal,day FROM web_xp_awards WHERE user_id=? AND kind='streak'", (user_id,))}
    return {
        'timezone': ZONE_NAME, 'total_xp': total, 'level': LEVELS[index],
        'next_level': LEVELS[index+1] if index+1 < len(LEVELS) else None,
        'levels': _level_roadmap(db, user_id, index),
        'today': {**week[-1], 'xp': today_xp, 'cap': DAY_CAP},
        'daily_steps': [{'minutes': minutes, 'xp': xp} for minutes, xp in DAILY],
        'streak': streak, 'achievements': achievements,
        'milestones': [{'days': days, 'xp': xp, 'earned_on': milestones.get(days)} for days, xp in STREAK],
        'week': week, **_history(db, user_id, before),
    }


def install_experience_routes(app, store):
    @app.get('/api/me/experience')
    def experience(request: Request, response: Response, before: int | None = Query(None, ge=1, le=2**63-1)):
        user = require_user(store, request)
        response.headers['Cache-Control'] = 'no-store'
        today = clock().astimezone(ZONE).date()
        with store.db() as db:
            db.execute('BEGIN')
            return overview(db, user['id'], today, before)

    @app.get('/api/me/experience/history')
    def history(request: Request, response: Response, kind: HistoryKind | None = None,
                before: int | None = Query(None, ge=1, le=2**63-1)):
        user = require_user(store, request)
        response.headers['Cache-Control'] = 'no-store'
        with store.db() as db:
            return _history(db, user['id'], before, kind)

    @app.get('/api/me/experience/calendar')
    def calendar(request: Request, response: Response, month: str | None = Query(None, pattern=r'^[0-9]{4}-(0[1-9]|1[0-2])$')):
        user = require_user(store, request)
        today = clock().astimezone(ZONE).date()
        try:
            first = date.fromisoformat(month+'-01') if month is not None else today.replace(day=1)
        except ValueError:
            raise HTTPException(422, '无效月份') from None
        if first > today:
            raise HTTPException(422, '不能查看未来月份')
        response.headers['Cache-Control'] = 'no-store'
        with store.db() as db:
            db.execute('BEGIN')
            return _calendar(db, user['id'], today, first)
