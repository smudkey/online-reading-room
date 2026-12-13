"""Canonical VIP dates for authorization, member history and admin previews."""
import calendar
import hashlib
import json
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

SHANGHAI = ZoneInfo('Asia/Shanghai')
RENEWAL_NOTICE_DAYS = 7


def as_datetime(value):
    parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def add_months(value, months):
    original_zone = value.tzinfo or timezone.utc
    value = value.replace(tzinfo=original_zone).astimezone(SHANGHAI)
    year, month = divmod(value.year * 12 + value.month - 1 + months, 12)
    month += 1
    return value.replace(year=year, month=month, day=min(value.day, calendar.monthrange(year, month)[1])).astimezone(original_zone)


def resolve_entitlements(grants, at, *, include_periods=False):
    """Project grants in their creation order; revoked grants contribute nothing."""
    at = at if at.tzinfo else at.replace(tzinfo=timezone.utc)
    expiry, lifetime = None, False
    periods = {}
    for grant in grants:
        created = as_datetime(grant['created_at'])
        start, end = None, None
        if grant['revoked_at'] is not None:
            state = 'revoked'
        elif created > at:
            state = 'scheduled'
        elif grant['lifetime']:
            lifetime = True
            start, state = created, 'active'
        elif grant['months'] > 0:
            start = max(created, expiry) if expiry else created
            end = expiry = add_months(start, grant['months'])
            state = 'queued' if start > at else 'active' if end > at else 'expired'
        else:
            state = 'unapplied'
        if include_periods:
            periods[grant['id']] = {
                'state': state,
                'starts_at': start.isoformat() if start else None,
                'expires_at': end.isoformat() if end else None,
            }
    return {
        'active': lifetime or bool(expiry and expiry > at),
        'lifetime': lifetime,
        'expires_at': expiry.isoformat() if not lifetime and expiry else None,
    }, periods


def renewal_status(state, at):
    days = None
    if state['lifetime']:
        status = 'lifetime'
    elif not state['active']:
        status = 'expired' if state['expires_at'] else 'reader'
    else:
        end = as_datetime(state['expires_at']).astimezone(SHANGHAI)
        days = max(0, (end.date() - at.astimezone(SHANGHAI).date()).days)
        status = 'expiring' if days <= RENEWAL_NOTICE_DAYS else 'active'
    return {'status': status, 'days_remaining': days}


def entitlement_rows(db, user_id, *, admin=False):
    extra = ',g.note' if admin else ''
    return db.execute(f"""SELECT g.id,g.order_id,g.months,g.lifetime,g.created_at,g.revoked_at,
        o.id AS own_order_id,o.plan_name {extra} FROM web_grants g
        LEFT JOIN web_orders o ON o.id=g.order_id AND o.user_id=g.user_id
        WHERE g.user_id=? ORDER BY g.created_at,g.id""",(user_id,)).fetchall()


def entitlement_history(rows, at, *, admin=False, offset=0, limit=None):
    membership, periods = resolve_entitlements(rows, at, include_periods=True)
    latest = list(reversed(rows))
    selected = latest[offset:] if limit is None else latest[offset:offset+limit]
    grants = []
    for row in selected:
        grants.append({
            'id': row['id'], 'source': 'order' if row['order_id'] else 'manual',
            'order_id': row['own_order_id'], 'plan_name': row['plan_name'],
            'months': row['months'], 'lifetime': bool(row['lifetime']),
            'created_at': row['created_at'], 'revoked_at': row['revoked_at'],
            **periods[row['id']], **({'note':row['note']} if admin else {}),
        })
    return {'membership':membership,'grants':grants,'total':len(rows)}


def entitlement_revision(rows):
    fields = ('id','order_id','months','lifetime','created_at','revoked_at')
    return hashlib.sha256(json.dumps([[row[field] for field in fields] for row in rows]).encode()).hexdigest()
