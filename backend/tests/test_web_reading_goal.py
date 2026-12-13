import json

from fastapi.testclient import TestClient

from test_web_personal import personal


GOAL = '/api/me/reading-goal'
NOW = '2026-12-12T08:00:00+00:00'


def test_daily_goal_is_optional_validated_and_private(personal, monkeypatch):
    _, app, a, b = personal
    monkeypatch.setattr('app.web_personal.now', lambda: NOW)
    with TestClient(app) as visitor:
        assert visitor.get(GOAL).status_code == 401
    data = a.get(GOAL).json()
    assert data['today'] == '2026-12-12' and data['timezone'] == 'Asia/Shanghai'
    assert data['daily_goal_minutes'] is None
    assert len(data['daily']) == 14 and all(count == 0 for count in data['daily'].values())
    assert a.patch(GOAL, json={'daily_goal_minutes': 25}).json() == {'daily_goal_minutes': 25}
    for bad in (True, 4, 181, 10.1, '10'):
        assert a.patch(GOAL, json={'daily_goal_minutes': bad}).status_code == 422
    assert a.get(GOAL).json()['daily_goal_minutes'] == 25
    assert b.get(GOAL).json()['daily_goal_minutes'] is None
    assert a.patch(GOAL, json={'daily_goal_minutes': None}).status_code == 200
    assert a.get(GOAL).json()['daily_goal_minutes'] is None


def test_goal_uses_only_visible_own_activity_splits_midnight_and_deduplicates(personal, monkeypatch):
    store, _, a, b = personal
    monkeypatch.setattr('app.web_personal.now', lambda: NOW)
    uid = a.get('/api/me').json()['id']

    def interval(key, book, start, end):
        body = {'id': key, 'book_id': book, 'start': start, 'end': end, 'sequence': 1}
        store.run("INSERT INTO web_personal VALUES(?,'interval',?,?,?)", (uid, key, json.dumps(body), NOW))

    interval('midnight', 'free', '2026-12-11T23:59:45+08:00', '2026-12-12T00:00:15+08:00')
    interval('overlap', 'vip', '2026-12-11T16:00:10Z', '2026-12-11T16:00:30Z')
    interval('old', 'free', '2026-11-02T00:00:00Z', '2026-11-02T00:00:30Z')
    interval('not-published', 'draft', '2026-12-12T01:00:00Z', '2026-12-12T01:00:30Z')
    interval('removed', 'removed', '2026-12-12T02:00:00Z', '2026-12-12T02:00:30Z')
    interval('clock-skew', 'free', '2026-12-12T07:59:50Z', '2026-12-12T08:00:15Z')
    store.run("INSERT INTO web_personal VALUES(?,'interval','bad-json','missing',?)", (uid, NOW))
    data = a.get(GOAL).json()
    assert data['daily']['2026-12-11'] == 15
    assert data['daily']['2026-12-12'] == 40
    assert sum(data['daily'].values()) == 55
    assert not any(b.get(GOAL).json()['daily'].values())


def test_reading_calendar_uses_month_boundaries_and_full_reading_time(personal, monkeypatch):
    store, app, a, b = personal
    monkeypatch.setattr('app.web_personal.now', lambda: NOW)
    uid = a.get('/api/me').json()['id']
    for key, book, begin, end in (
        ('cross', 'free', '2026-11-30T23:00:00+08:00', '2026-12-01T00:10:00+08:00'),
        ('extra', 'vip', '2026-12-01T00:05:00+08:00', '2026-12-01T00:15:00+08:00'),
        ('hidden', 'draft', '2026-11-01T00:00:00+08:00', '2026-11-01T01:00:00+08:00'),
    ):
        store.run("INSERT INTO web_personal VALUES(?,'interval',?,?,?)",
                  (uid, key, json.dumps({'book_id': book, 'start': begin, 'end': end, 'sequence': 1}), NOW))
    path = GOAL+'/calendar'
    nov = a.get(path+'?month=2026-11').raise_for_status().json()
    assert nov['daily']['2026-11-30'] == 3600 and sum(nov['daily'].values()) == 3600
    assert len(nov['daily']) == 30 and nov['next_month'] == '2026-12' and nov['previous_month'] is None
    dec = a.get(path).raise_for_status().json()
    assert dec['month'] == '2026-12' and dec['previous_month'] == '2026-11' and dec['next_month'] is None
    assert dec['daily']['2026-12-01'] == 900 and len(dec['daily']) == 12
    assert len(a.get(path+'?month=2024-02').raise_for_status().json()['daily']) == 29
    assert a.get(path+'?month=2027-01').status_code == a.get(path+'?month=2026-13').status_code == 422
    assert not any(b.get(path).json()['daily'].values()) and b.get(path).json()['previous_month'] is None
    assert a.get(path).headers['Cache-Control'] == 'no-store'
    with TestClient(app) as visitor:
        assert visitor.get(path).status_code == 401
