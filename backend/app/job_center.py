"""Bounded task views. Archiving changes visibility, never deletes job history."""
from pathlib import Path

STATUSES = ('queued', 'running', 'done', 'failed', 'cancelled')
ROOT_JOB = "(j.parent_id IS NULL OR NOT EXISTS(SELECT 1 FROM jobs p WHERE p.id=j.parent_id AND p.type='scan'))"
SELECT_JOB = """SELECT j.*,b.title AS book_title,v.path AS source_path,d.name AS directory_name
FROM jobs j LEFT JOIN versions v ON v.id=j.version_id AND j.type<>'scan'
LEFT JOIN books b ON b.id=v.book_id LEFT JOIN directories d ON d.id=j.version_id AND j.type='scan' """


def _jobs(db, where, args=(), tail=''):
    result = [dict(row) for row in db.execute(SELECT_JOB + 'WHERE ' + where + ' ' + tail, args)]
    for job in result:
        source = job.pop('source_path')
        job['filename'] = Path(source).name if source else ''
    return result


def _summaries(db, jobs):
    scans = {job['id']: job for job in jobs if job['type'] == 'scan'}
    if not scans:
        return
    for job in scans.values():
        job['summary'] = dict.fromkeys(('total', *STATUSES), 0)
    marks = ','.join('?' for _ in scans)
    for row in db.execute(f'SELECT parent_id,status,count(*) AS n FROM jobs WHERE parent_id IN ({marks}) GROUP BY parent_id,status', tuple(scans)):
        summary = scans[row['parent_id']]['summary']
        summary['total'] += row['n']
        if row['status'] in STATUSES:
            summary[row['status']] = row['n']


def _paging(total, page, size):
    pages = max(1, (total + size - 1) // size)
    return {'total': total, 'page': min(max(1, page), pages), 'pages': pages, 'page_size': size}


def center(store, archive_page=1, archive_size=10, include_archive=False):
    with store.db() as db:
        db.execute('BEGIN')
        latest = _jobs(db, "j.type='scan' AND " + ROOT_JOB, tail='ORDER BY j.created DESC,j.rowid DESC LIMIT 1')
        latest_id = latest[0]['id'] if latest else ''
        condition = ROOT_JOB + ' AND j.id<>?'
        total = db.execute('SELECT count(*) FROM jobs j WHERE ' + condition, (latest_id,)).fetchone()[0]
        archive = _paging(total, archive_page, archive_size)
        archive['items'] = _jobs(db, condition, (latest_id, archive_size, (archive['page'] - 1) * archive_size),
                                 'ORDER BY j.created DESC,j.rowid DESC LIMIT ? OFFSET ?') if include_archive else []
        _summaries(db, latest + archive['items'])
        active = db.execute("SELECT count(*) FROM jobs j WHERE " + condition + " AND (j.status IN ('queued','running') OR EXISTS(SELECT 1 FROM jobs c WHERE c.parent_id=j.id AND c.status IN ('queued','running')))", (latest_id,)).fetchone()[0]
        return {'latest_scan': latest[0] if latest else None, 'archive': archive, 'active_archived': active}


def children(store, jid, page=1, page_size=20):
    with store.db() as db:
        db.execute('BEGIN')
        parents = _jobs(db, "j.id=? AND j.type='scan'", (jid,))
        if not parents:
            raise ValueError('扫描任务不存在')
        _summaries(db, parents)
        summary = parents[0]['summary']
        result = _paging(summary['total'], page, page_size)
        result['summary'] = summary
        result['items'] = _jobs(db, 'j.parent_id=?', (jid, page_size, (result['page'] - 1) * page_size),
                                'ORDER BY j.created,j.rowid LIMIT ? OFFSET ?')
        return result
