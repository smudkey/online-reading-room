"""Time-based effective access. Configured policies remain unchanged at expiry."""
from datetime import datetime, timezone


def utc_now():
    return datetime.now(timezone.utc)


def utc_iso(moment):
    return moment.astimezone(timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')


def parse_deadline(value):
    if not isinstance(value, str) or not 19 <= len(value) <= 40:
        raise ValueError('invalid deadline')
    moment = datetime.fromisoformat(value)
    if moment.utcoffset() is None:
        raise ValueError('deadline must include a time zone')
    return utc_iso(moment)


def effective_mode(policy, stamp):
    until = policy.get('free_until')
    if policy['access_mode'] == 'vip' and until and until > stamp:
        return 'free'
    return policy['access_mode']


def access_payload(policy, mode, privileged=False, *, signed_in=True, show_expired=False):
    result = {
        'mode': mode, 'published': bool(policy['published']),
        'can_read_full': signed_in and (privileged or mode == 'free'),
        'preview_pages': policy['preview_pages'], 'preview_chars': policy['preview_chars'],
    }
    if policy.get('free_until') and (show_expired or policy['access_mode'] == 'vip' and mode == 'free'):
        result['free_until'] = policy['free_until']
    return result
