from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from test_web_catalog import imported, publish, site


START = datetime(2026, 12, 1, 0, tzinfo=timezone.utc)


def setup_activity(site, monkeypatch):
    from app import web_experience

    _, admin, reader = site
    book = imported(admin, 'active.txt', b'Enough text to read online.')
    publish(admin, book)
    version_id = book['versions'][0]['id']
    stamp = [START]
    monkeypatch.setattr(web_experience, 'clock', lambda: stamp[0])

    def report(start, end, ident=None, client=reader):
        body = {'id': ident or f'{start.isoformat()}:{end.isoformat()}', 'book_id': book['id'], 'version_id': version_id,
                'start': start.isoformat(), 'end': end.isoformat()}
        return client.post('/api/activity', json=body).raise_for_status().json()

    def read(start, minutes):
        for n in range(minutes*2):
            begin = start+timedelta(seconds=n*30)
            stamp[0] = begin+timedelta(seconds=30)
            receipt = report(begin, stamp[0])
        return receipt

    def experience(client=reader, query=''):
        return client.get('/api/me/experience'+query).raise_for_status().json()

    return admin, reader, stamp, report, read, experience


def test_experience_caps_daily_awards_and_ignores_duplicate_overlap_and_stale_activity(site, monkeypatch):
    admin, reader, stamp, report, read, experience = setup_activity(site, monkeypatch)
    assert experience()['total_xp'] == 0
    # Stale and future packets may still be useful to historical statistics, but earn no XP.
    report(START-timedelta(minutes=4), START-timedelta(minutes=3, seconds=30))
    report(START, START+timedelta(seconds=30), ident='future')
    assert experience()['today']['seconds'] == 0
    read(START, 5)
    assert experience()['today']['seconds'] == 300
    assert experience()['total_xp'] == 10
    report(stamp[0]-timedelta(seconds=30), stamp[0], ident='another-device')
    report(stamp[0]-timedelta(seconds=30), stamp[0])
    assert len(experience()['history']) == 1
    assert experience()['today']['seconds'] == 300
    assert read(stamp[0], 15)['experience'] == {'earned_xp': 20, 'level_up': None}
    upgrade = read(stamp[0], 25)['experience']
    assert upgrade['earned_xp'] == 30 and upgrade['level_up']['number'] == 2
    assert read(stamp[0], 5) == {'ok': True}
    current = experience()
    assert current['today']['seconds'] == 2700
    assert current['today']['xp'] == current['today']['cap'] == current['total_xp'] == 60
    assert current['level']['number'] == 2 and current['next_level']['threshold'] == 180
    assert current['levels'][0]['earned_on'] is None  # The initial level has no XP award.
    assert current['levels'][1]['earned_on'] == '2026-12-01'
    assert current['levels'][1]['earned_from'] == {'kind':'reading','goal':45}
    assert current['levels'][2]['earned_on'] is None
    assert {row['goal'] for row in current['history']} == {5, 20, 45}
    assert experience(admin)['total_xp'] == 0
    assert reader.post('/api/me/experience', json={'xp': 99}).status_code == 403
    assert reader.get('/api/me/experience?before=0').status_code == 422


def test_midnight_and_streak_awards_are_local_and_one_time(site, monkeypatch):
    _, _, stamp, report, read, experience = setup_activity(site, monkeypatch)
    midnight = START+timedelta(hours=16)
    stamp[0] = midnight+timedelta(seconds=15)
    report(midnight-timedelta(seconds=15), stamp[0])
    data = experience()
    assert data['today']['day'] == midnight.astimezone(ZoneInfo('Asia/Shanghai')).date().isoformat()
    assert [day['seconds'] for day in data['week'][-2:]] == [15, 15]
    for day in (0, 1, 2):
        read(midnight+timedelta(days=day, hours=1), 5)
    data = experience()
    assert data['streak'] == {'current': 3, 'longest': 3}
    assert data['total_xp'] == 45
    assert data['history'][0]['kind'] == 'streak'
    assert experience(query=f"?before={data['history'][0]['id']}")['history'][0]['id'] < data['history'][0]['id']
    for day in (5, 6, 7):
        read(midnight+timedelta(days=day, hours=1), 5)
    data = experience()
    assert sum(row['kind']=='streak' for row in data['history']) == 1
    assert data['total_xp'] == 75
    stamp[0] += timedelta(days=2)
    assert experience()['streak'] == {'current': 0, 'longest': 3}


def test_earned_achievements_and_filtered_history_use_the_same_private_activity(site, monkeypatch):
    from fastapi.testclient import TestClient

    admin, reader, stamp, _, read, experience = setup_activity(site, monkeypatch)

    def tracks(data):
        return {track['kind']: track for track in data['achievements']}

    first = tracks(experience())
    assert first['days']['value'] == first['minutes']['value'] == 0
    assert all(not milestone['earned_on'] for track in first.values() for milestone in track['milestones'])

    # Gaps break the streak without losing cumulative progress. The extra five
    # minutes on day one are above the existing cap and do not count twice.
    read(START, 50)
    for day in (1, 2, 4, 5, 7):
        read(START+timedelta(days=day), 20)
    data = experience()
    earned = tracks(data)
    assert data['streak'] == {'current': 1, 'longest': 3}
    assert data['total_xp'] == 225  # Achievements don't mint extra XP.
    assert earned['days']['value'] == 6 and earned['minutes']['value'] == 145
    assert earned['days']['milestones'][0] == {'goal': 1, 'earned_on': '2026-12-01'}
    assert earned['minutes']['milestones'][0] == {'goal': 120, 'earned_on': '2026-12-06'}
    assert earned['minutes']['milestones'][1]['earned_on'] is None
    assert tracks(experience(admin))['days']['value'] == 0
    assert [(level['number'], level['earned_on']) for level in data['levels'] if level['earned_on']] == [
        (2, '2026-12-01'), (3, '2026-12-06'),
    ]
    assert data['levels'] == experience(query=f"?before={data['history'][-1]['id']}")['levels']
    assert not any(level['earned_on'] for level in experience(admin)['levels'])

    def history(query='', client=reader):
        return client.get('/api/me/experience/history'+query)

    all_entries = history().raise_for_status().json()
    assert all_entries == {'history': data['history'], 'next_before': data['next_before']}
    daily = history('?kind=reading').raise_for_status().json()
    assert len(daily['history']) == 12 and all(row['kind']=='reading' for row in daily['history'])
    rest = history(f"?kind=reading&before={daily['next_before']}").raise_for_status().json()
    assert len(rest['history']) == 1 and rest['next_before'] is None
    assert rest['history'][0]['id'] < daily['history'][-1]['id']
    streak = history('?kind=streak').raise_for_status().json()
    assert len(streak['history']) == 1 and streak['history'][0]['xp'] == 15
    assert streak['next_before'] is None
    assert history(client=admin).json() == {'history': [], 'next_before': None}
    assert history().headers['Cache-Control'] == 'no-store'
    assert history('?kind=other').status_code == history('?before=0').status_code == 422
    with TestClient(site[0]) as guest:
        assert history(client=guest).status_code == 401


def test_calendar_splits_months_in_site_timezone_and_exposes_only_own_awards(site, monkeypatch):
    from fastapi.testclient import TestClient

    admin, reader, stamp, report, read, _ = setup_activity(site, monkeypatch)
    midnight = START-timedelta(hours=8)  # Dec 1, 00:00 in Shanghai.
    read(midnight-timedelta(minutes=10), 5)
    stamp[0] = midnight+timedelta(seconds=15)
    report(midnight-timedelta(seconds=15), stamp[0])
    read(midnight+timedelta(hours=1), 5)
    read(midnight+timedelta(days=1, hours=1), 5)

    def month(value=None, client=reader):
        return client.get('/api/me/experience/calendar', params={} if value is None else {'month': value})

    november = month('2026-11').raise_for_status().json()
    december = month().raise_for_status().json()
    assert november['previous_month'] is None and november['next_month'] == '2026-12'
    assert december['month'] == '2026-12' and december['previous_month'] == '2026-11'
    assert december['next_month'] is None and december['today'] == '2026-12-02'
    assert november['days'][-1] == {'day':'2026-11-30','seconds':315,'qualified':True,'reading_xp':10,'streak_xp':0}
    assert december['days'][:2] == [
        {'day':'2026-12-01','seconds':315,'qualified':True,'reading_xp':10,'streak_xp':0},
        {'day':'2026-12-02','seconds':300,'qualified':True,'reading_xp':10,'streak_xp':15},
    ]
    assert len(december['days']) == 31 and not december['days'][2]['qualified']
    assert len(month('2024-02').raise_for_status().json()['days']) == 29
    own = month(client=admin).json()
    assert own['previous_month'] is None and not any(day['seconds'] or day['streak_xp'] for day in own['days'])
    assert month('2027-01').status_code == month('2026-13').status_code == month('0000-01').status_code == 422
    assert month().headers['Cache-Control'] == 'no-store'
    with TestClient(site[0]) as guest:
        assert month(client=guest).status_code == 401
