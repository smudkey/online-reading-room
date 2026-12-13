"""Short-lived registration codes bound to one mailbox."""
from email.message import EmailMessage
import hashlib
import hmac
import math
import os
import re
import secrets
import time

from fastapi import HTTPException

from . import web_mail


CODE_LIFETIME = 600
RESEND_AFTER = 60
MAX_ATTEMPTS = 5
UNCONFIGURED = '邮箱验证暂不可用，请联系管理员'
INVALID = '验证码错误、已过期或尝试次数过多，请重新获取'
_DOMAIN_LABEL = r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
_MAILBOX = re.compile(r"[a-z0-9_+.'-]{1,64}@" + rf"(?:{_DOMAIN_LABEL}\.)+{_DOMAIN_LABEL}")


def required():
    return os.getenv('REGISTRATION_EMAIL_VERIFICATION', '0') == '1'


def mail_config():
    config = web_mail.settings()
    return config if config and config.verified_registration else None


def validated_recipient(email):
    if not _MAILBOX.fullmatch(email) or '..' in email or email.startswith('.') or '.@' in email:
        raise HTTPException(422, '电子邮件地址不正确')
    return email


def clock():
    return time.time()


def new_code():
    return f'{secrets.randbelow(1_000_000):06d}'


def _digest(email, code, secret):
    payload = f'reading-room:registration:v1\n{email}\n{code}'.encode()
    return hmac.new(secret.encode(), payload, hashlib.sha256).hexdigest()


def reserve(store, email, secret):
    now = clock()
    with store.db() as db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('DELETE FROM web_registration_codes WHERE expires_at<=?', (now,))
        previous = db.execute('SELECT issued_at,digest FROM web_registration_codes WHERE email=?', (email,)).fetchone()
        if previous and now < previous['issued_at']+RESEND_AFTER:
            wait = math.ceil(previous['issued_at']+RESEND_AFTER-now)
            raise HTTPException(429, '验证码发送太频繁，请稍后重试', headers={'Retry-After':str(wait)})
        code = new_code()
        digest = _digest(email, code, secret)
        while previous and hmac.compare_digest(digest, previous['digest']):
            code = new_code()
            digest = _digest(email, code, secret)
        db.execute('''INSERT INTO web_registration_codes(email,digest,issued_at,expires_at,attempts,delivered)
                      VALUES(?,?,?,?,0,0) ON CONFLICT(email) DO UPDATE SET digest=excluded.digest,
                      issued_at=excluded.issued_at,expires_at=excluded.expires_at,attempts=0,delivered=0''',
                   (email, digest, now, now+CODE_LIFETIME))
        registered = db.execute('SELECT 1 FROM web_users WHERE email=?', (email,)).fetchone()
    return code, digest, not registered


def deliver(store, config, email, code, digest):
    message = EmailMessage()
    message['From'], message['To'] = config.sender, email
    message['Subject'] = '在线阅览室 · 注册验证码'
    message.set_content(f'你的在线阅览室注册验证码：{code}\n\n验证码 10 分钟内有效，仅可使用一次。\n'
                        '如果不是你发起的注册，请忽略这封邮件。请勿向他人透露验证码。')
    try:
        web_mail.send_message(config, message)
    except (OSError, ValueError) as error:
        store.run('DELETE FROM web_registration_codes WHERE email=? AND digest=?', (email,digest))
        raise HTTPException(503, '验证码邮件暂未发出，请稍后重试') from error
    store.run('UPDATE web_registration_codes SET delivered=1 WHERE email=? AND digest=?', (email,digest))


def verify(db, email, code, secret):
    row = db.execute('SELECT digest,attempts FROM web_registration_codes WHERE email=? AND delivered=1 AND expires_at>?',
                     (email,clock())).fetchone()
    if row is None or row['attempts']>=MAX_ATTEMPTS:
        return False
    if hmac.compare_digest(row['digest'], _digest(email,code,secret)):
        return True
    db.execute('UPDATE web_registration_codes SET attempts=attempts+1 WHERE email=?', (email,))
    return False
