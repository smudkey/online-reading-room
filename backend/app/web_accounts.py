"""Independent multi-user account schema and routes for the public web edition."""
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
from datetime import datetime, timezone
from email.message import EmailMessage
from fastapi import HTTPException, Request, Response
from . import web_mail, web_registration
from .web_order_lifecycle import initialize_order_ledger

COOKIE = 'reader_session'
SESSION_SECONDS = 30 * 24 * 3600

def timestamp():
    return datetime.now(timezone.utc).isoformat()

def audit(db, actor_id, action, target, details):
    db.execute('INSERT INTO web_audit(id,actor_id,action,target,details,created_at) VALUES(?,?,?,?,?,?)',
               (secrets.token_hex(16), actor_id, action, str(target), json.dumps(details, ensure_ascii=False), timestamp()))

def initialize_web(store):
    with store.db() as db:
        db.executescript('''
        CREATE TABLE IF NOT EXISTS web_users(id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE,
          email TEXT NOT NULL COLLATE NOCASE UNIQUE, password TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'reader',
          status TEXT NOT NULL DEFAULT 'active', created TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS web_sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES web_users(id),expires REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS web_user_avatars(user_id TEXT PRIMARY KEY REFERENCES web_users(id) ON DELETE CASCADE,
            revision TEXT NOT NULL, jpeg BLOB NOT NULL CHECK(length(jpeg)<=92160));
        CREATE TABLE IF NOT EXISTS web_personal(user_id TEXT,kind TEXT,key TEXT,value TEXT,updated TEXT,PRIMARY KEY(user_id,kind,key));
        CREATE TABLE IF NOT EXISTS web_xp_days(
            user_id TEXT NOT NULL REFERENCES web_users(id) ON DELETE CASCADE,
            day TEXT NOT NULL, active_ms INTEGER NOT NULL, windows TEXT NOT NULL,
            PRIMARY KEY(user_id,day));
        CREATE TABLE IF NOT EXISTS web_xp_awards(
            id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES web_users(id) ON DELETE CASCADE,
            event_key TEXT NOT NULL, kind TEXT NOT NULL, day TEXT NOT NULL, goal INTEGER NOT NULL,
            xp INTEGER NOT NULL CHECK(xp > 0), UNIQUE(user_id,event_key));
        CREATE INDEX IF NOT EXISTS web_xp_user_history ON web_xp_awards(user_id,id DESC);
        CREATE INDEX IF NOT EXISTS web_xp_user_day ON web_xp_awards(user_id,day);
        CREATE TABLE IF NOT EXISTS web_book_policies(book_id TEXT PRIMARY KEY,access_mode TEXT DEFAULT 'vip',published INTEGER DEFAULT 0,preview_pages INTEGER DEFAULT 15,preview_chars INTEGER DEFAULT 2000,free_until TEXT);
        CREATE TABLE IF NOT EXISTS web_book_grants(
            user_id TEXT NOT NULL REFERENCES web_users(id) ON DELETE CASCADE,
            book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
            granted_at TEXT NOT NULL, revoked_at TEXT,
            PRIMARY KEY(user_id,book_id));
        CREATE INDEX IF NOT EXISTS web_book_grants_by_book ON web_book_grants(book_id,revoked_at,user_id);
        CREATE TABLE IF NOT EXISTS web_password_resets(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES web_users(id),expires REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS web_registration_codes(
            email TEXT PRIMARY KEY, digest TEXT NOT NULL, issued_at REAL NOT NULL, expires_at REAL NOT NULL,
            attempts INTEGER NOT NULL, delivered INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS web_registration_code_expiry ON web_registration_codes(expires_at);
        CREATE TABLE IF NOT EXISTS web_plans(id TEXT PRIMARY KEY,name TEXT NOT NULL,months INTEGER NOT NULL,lifetime INTEGER NOT NULL DEFAULT 0,price_cents INTEGER NOT NULL DEFAULT 0,enabled INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS web_orders(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES web_users(id),plan_id TEXT NOT NULL,plan_name TEXT NOT NULL,months INTEGER NOT NULL,lifetime INTEGER NOT NULL,price_cents INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',reference TEXT NOT NULL DEFAULT '',note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,submitted_at TEXT,confirmed_at TEXT,confirmed_by TEXT,admin_note TEXT NOT NULL DEFAULT '',revoked_at TEXT);
        CREATE TABLE IF NOT EXISTS web_grants(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES web_users(id),order_id TEXT UNIQUE,months INTEGER NOT NULL DEFAULT 0,lifetime INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,revoked_at TEXT,actor_id TEXT,note TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS web_audit(id TEXT PRIMARY KEY,actor_id TEXT,action TEXT,target TEXT,details TEXT,created_at TEXT);
        CREATE TABLE IF NOT EXISTS web_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS web_rate_limits(key TEXT PRIMARY KEY,started REAL NOT NULL,attempts INTEGER NOT NULL);
        ''')
        db.execute('BEGIN IMMEDIATE')
        if 'free_until' not in {row['name'] for row in db.execute('PRAGMA table_info(web_book_policies)')}:
            db.execute('ALTER TABLE web_book_policies ADD COLUMN free_until TEXT')
        initialize_order_ledger(db)
        for plan_id, name, months, lifetime in [('monthly','月度会员',1,0),('quarterly','季度会员',3,0),('yearly','年度会员',12,0),('lifetime','终身会员',0,1)]:
            db.execute('INSERT OR IGNORE INTO web_plans(id,name,months,lifetime) VALUES(?,?,?,?)',(plan_id,name,months,lifetime))
        needs_setup = not db.execute("SELECT 1 FROM web_users WHERE role='admin'").fetchone()
    if needs_setup:
        try:
            with (store.root/'setup-token.txt').open('x', encoding='utf-8') as file:
                file.write(secrets.token_urlsafe(32))
        except FileExistsError:
            pass

def public_user(row):
    return {key: row[key] for key in ('id','username','email','role','status','created')}

def current_user(store, request):
    token = request.cookies.get(COOKIE, '')
    if not token:
        return None
    row = store.one('SELECT u.* FROM web_users u JOIN web_sessions s ON s.user_id=u.id WHERE s.token=? AND s.expires>? AND u.status=\'active\'', (hashlib.sha256(token.encode()).hexdigest(), time.time()))
    return public_user(row) if row else None

def require_user(store, request):
    user = current_user(store, request)
    if not user:
        raise HTTPException(401, '请先登录')
    return user

def require_admin(store, request):
    user = require_user(store, request)
    if user['role'] != 'admin':
        raise HTTPException(403, '需要管理员权限')
    return user

def password_hash(password):
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac('sha256', password.encode(), salt.encode(), 310000).hex()
    return f'pbkdf2_sha256$310000${salt}${digest}'

def password_matches(password, encoded):
    try:
        algorithm, rounds, salt, digest = encoded.split('$')
        if algorithm != 'pbkdf2_sha256':
            return False
        actual = hashlib.pbkdf2_hmac('sha256', password.encode(), salt.encode(), int(rounds)).hex()
        return hmac.compare_digest(actual, digest)
    except (ValueError, TypeError, AttributeError):
        return False

def validate_password(value):
    if not isinstance(value, str) or not 12 <= len(value) <= 256:
        raise HTTPException(422, '密码需要 12 至 256 个字符')
    return value

def text_field(body, key, maximum=2000):
    value = body.get(key, '')
    if not isinstance(value, str) or len(value) > maximum:
        raise HTTPException(422, f'{key} 格式不正确')
    return value.strip()

def credentials(body, admin=False):
    username = text_field(body, 'username', 64) or ('admin' if admin else '')
    email = text_field(body, 'email', 254).lower()
    if not re.fullmatch(r'[\w.-]{3,64}', username, re.UNICODE):
        raise HTTPException(422, '用户名需要 3 至 64 个字母、数字、下划线、点或短横线')
    if (email or not admin) and not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', email):
        raise HTTPException(422, '电子邮件地址不正确')
    return username, email, validate_password(body.get('password'))

def rate_limit(store, request, action, identity='', limit=10, window=300, per_ip=True):
    peer=(request.client.host if request.client else 'unknown') if per_ip else '*'
    key=hashlib.sha256(f'{action}:{peer}:{identity.lower()}'.encode()).hexdigest()
    tick=time.time()
    blocked=False
    with store.db() as db:
        db.execute('BEGIN IMMEDIATE')
        row=db.execute('SELECT * FROM web_rate_limits WHERE key=?',(key,)).fetchone()
        if row and tick-row['started']<window:
            blocked=row['attempts']>=limit
            if not blocked:db.execute('UPDATE web_rate_limits SET attempts=attempts+1 WHERE key=?',(key,))
        else:
            db.execute('INSERT OR REPLACE INTO web_rate_limits VALUES(?,?,1)',(key,tick))
        db.execute('DELETE FROM web_rate_limits WHERE started<?',(tick-86400,))
    if blocked:raise HTTPException(429,'尝试次数较多，请稍后重试',headers={'Retry-After':str(window)})

def issue_session(store, user_id, request, response, expected_password=None):
    token = secrets.token_urlsafe(40)
    with store.db() as db:
        db.execute('BEGIN IMMEDIATE')
        user=db.execute('SELECT password,status FROM web_users WHERE id=?',(user_id,)).fetchone()
        if not user or user['status']!='active' or expected_password is not None and not hmac.compare_digest(user['password'],expected_password):
            raise HTTPException(401,'账号凭据已更新，请重新登录')
        db.execute('DELETE FROM web_sessions WHERE expires<=?', (time.time(),))
        db.execute('INSERT INTO web_sessions VALUES(?,?,?)',(hashlib.sha256(token.encode()).hexdigest(),user_id,time.time()+SESSION_SECONDS))
    response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True, samesite='lax', secure=os.environ.get('COOKIE_SECURE')=='1' or request.url.scheme=='https', path='/')

def install_account_routes(app, store):
    def auth_result(user):
        from .web_membership import membership
        if user:
            avatar = store.one('SELECT revision FROM web_user_avatars WHERE user_id=?', (user['id'],))
            user = {**user, 'avatar_revision': avatar['revision'] if avatar else None}
        required = web_registration.required()
        return {'needs_setup': not bool(store.one("SELECT id FROM web_users WHERE role='admin'")), 'authenticated': bool(user), 'user': user, 'membership':membership(store,user['id']) if user else None,
                'registration_email_required':required, 'registration_email_ready':required and web_registration.mail_config() is not None}

    @app.get('/api/auth/status')
    def status(request: Request):
        return auth_result(current_user(store, request))

    @app.post('/api/auth/register/email-code')
    def send_registration_code(body: dict, request: Request):
        if not web_registration.required():
            raise HTTPException(404, '当前注册方式不需要邮箱验证码')
        config = web_registration.mail_config()
        if config is None:
            raise HTTPException(503, web_registration.UNCONFIGURED)
        email = web_registration.validated_recipient(text_field(body,'email',254).lower())
        rate_limit(store,request,'registration-code-ip',limit=30,window=3600)
        rate_limit(store,request,'registration-code-address',email,limit=5,window=3600,per_ip=False)
        code,digest,send = web_registration.reserve(store,email,config.password)
        if send:
            web_registration.deliver(store,config,email,code,digest)
        # A registered address receives no message, but has the same response and limits.
        return {'ok':True,'retry_after':web_registration.RESEND_AFTER,'expires_in':web_registration.CODE_LIFETIME}

    @app.post('/api/auth/register')
    def register(body: dict, request: Request, response: Response):
        required = web_registration.required()
        config = web_registration.mail_config() if required else None
        if required and config is None:
            raise HTTPException(503, web_registration.UNCONFIGURED)
        rate_limit(store,request,'register',limit=10,window=3600)
        username,email,password = credentials(body)
        code = text_field(body,'email_code',16) if required else ''
        if required and not re.fullmatch(r'[0-9]{6}',code):
            raise HTTPException(422,'请输入 6 位邮箱验证码')
        user_id=secrets.token_hex(16)
        try:
            with store.db() as db:
                db.execute('BEGIN IMMEDIATE')
                verified = not required or web_registration.verify(db,email,code,config.password)
                if verified:
                    db.execute('INSERT INTO web_users VALUES(?,?,?,?,?,?,?)',(user_id,username,email,password_hash(password),'reader','active',timestamp()))
                    if required:
                        db.execute('DELETE FROM web_registration_codes WHERE email=?',(email,))
        except sqlite3.IntegrityError:
            raise HTTPException(409, '用户名或电子邮件已被使用')
        if not verified:
            raise HTTPException(400, web_registration.INVALID)
        issue_session(store,user_id,request,response)
        return auth_result(public_user(store.one('SELECT * FROM web_users WHERE id=?',(user_id,))))

    @app.post('/api/auth/setup')
    def setup(body: dict, request: Request, response: Response):
        username,email,password=credentials(body,admin=True)
        path=store.root/'setup-token.txt'
        supplied=body.get('token',body.get('setup_token',''))
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            if db.execute("SELECT id FROM web_users WHERE role='admin'").fetchone():
                raise HTTPException(409,'管理员已设置')
            if not isinstance(supplied,str) or not path.exists() or not hmac.compare_digest(supplied.encode(),path.read_text(encoding='utf-8').strip().encode()):
                raise HTTPException(403,'设置码不正确')
            user_id=secrets.token_hex(16)
            try:
                db.execute('INSERT INTO web_users VALUES(?,?,?,?,?,?,?)',(user_id,username,email,password_hash(password),'admin','active',timestamp()))
            except sqlite3.IntegrityError:
                raise HTTPException(409,'用户名或电子邮件已被使用')
            audit(db,user_id,'account.setup',user_id,{})
        path.unlink(missing_ok=True)
        issue_session(store,user_id,request,response)
        return auth_result(public_user(store.one('SELECT * FROM web_users WHERE id=?',(user_id,))))

    @app.get('/api/auth/local-setup-code')
    def local_code(request: Request):
        if os.environ.get('ALLOW_LOCAL_SETUP_CODE')!='1':
            raise HTTPException(403,'请从服务器 setup-token.txt 获取设置码')
        if not request.client or request.client.host not in ('127.0.0.1','::1') or request.url.hostname not in ('127.0.0.1','localhost','::1') or any(key in request.headers for key in ('forwarded','x-forwarded-for','x-forwarded-host')):
            raise HTTPException(403,'仅允许本机访问')
        if store.one("SELECT id FROM web_users WHERE role='admin'"):
            raise HTTPException(409,'管理员已设置')
        return {'token':(store.root/'setup-token.txt').read_text(encoding='utf-8').strip()}

    @app.post('/api/auth/login')
    def login(body: dict, request: Request, response: Response):
        username=text_field(body,'username',254)
        rate_limit(store,request,'login-ip',limit=60)
        rate_limit(store,request,'login-account',username,limit=10)
        password=body.get('password','')
        if not isinstance(password,str) or len(password)>256:
            raise HTTPException(401,'用户名或密码不正确')
        row=store.one('SELECT * FROM web_users WHERE username=? COLLATE NOCASE OR email=? COLLATE NOCASE',(username,username))
        if not row or row['status']!='active' or not password_matches(password,row['password']):
            raise HTTPException(401,'用户名或密码不正确')
        issue_session(store,row['id'],request,response,expected_password=row['password'])
        return auth_result(public_user(row))

    @app.post('/api/auth/logout')
    def logout(request: Request, response: Response):
        token=request.cookies.get(COOKIE,'')
        store.run('DELETE FROM web_sessions WHERE token=?',(hashlib.sha256(token.encode()).hexdigest(),))
        response.delete_cookie(COOKIE,path='/')
        return {'ok':True}

    @app.get('/api/me')
    def me(request: Request):
        user=require_user(store,request)
        from .web_membership import membership
        return {**user,'membership':membership(store,user['id'])}

    @app.post('/api/auth/change-password')
    def change_password(body: dict,request: Request,response: Response):
        user=require_user(store,request)
        password=validate_password(body.get('new_password'))
        row=store.one('SELECT password FROM web_users WHERE id=?',(user['id'],))
        if not password_matches(body.get('current_password',''),row['password']):
            raise HTTPException(403,'当前密码不正确')
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            changed=db.execute("UPDATE web_users SET password=? WHERE id=? AND password=? AND status='active'",(password_hash(password),user['id'],row['password']))
            if changed.rowcount!=1:raise HTTPException(409,'密码或账号状态已更新，请重新登录')
            db.execute('DELETE FROM web_sessions WHERE user_id=?',(user['id'],))
            db.execute('DELETE FROM web_password_resets WHERE user_id=?',(user['id'],))
            audit(db,user['id'],'account.password_changed',user['id'],{})
        response.delete_cookie(COOKIE,path='/')
        return {'ok':True}

    @app.post('/api/auth/forgot-password')
    def forgot_password(body:dict,request:Request):
        rate_limit(store,request,'forgot-ip',limit=15,window=3600)
        config=web_mail.settings()
        base_url=os.environ.get('PUBLIC_BASE_URL','').rstrip('/')
        if config is None or not base_url.startswith(('https://','http://')):
            raise HTTPException(503,'尚未配置邮件找回服务，请联系管理员')
        email=text_field(body,'email',254).lower()
        rate_limit(store,request,'forgot-email',email,limit=5,window=3600)
        row=store.one("SELECT id,email FROM web_users WHERE email=? AND status='active'",(email,))
        if row:
            token=secrets.token_urlsafe(40)
            message=EmailMessage()
            message['From']=config.sender
            message['To']=row['email']
            message['Subject']='阅读器密码重置'
            message.set_content(f'请在一小时内打开以下链接设置新密码：\n{base_url}/#/reset?token={token}\n如果不是您发起的请求，请忽略此邮件。')
            with store.db() as db:
                db.execute('DELETE FROM web_password_resets WHERE user_id=?',(row['id'],))
                db.execute('INSERT INTO web_password_resets VALUES(?,?,?)',(hashlib.sha256(token.encode()).hexdigest(),row['id'],time.time()+3600))
            try:
                web_mail.send_message(config,message)
            except Exception:
                store.run('DELETE FROM web_password_resets WHERE token=?',(hashlib.sha256(token.encode()).hexdigest(),))
                # Do not reveal whether the address exists when SMTP fails.
        return {'ok':True,'message':'如果该邮箱已注册，重置邮件将发送到该地址'}

    @app.post('/api/auth/reset-password')
    def reset_password(body:dict,request:Request):
        rate_limit(store,request,'reset',limit=15)
        password=validate_password(body.get('password',body.get('new_password')))
        token=text_field(body,'token',512)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            row=db.execute('SELECT user_id FROM web_password_resets WHERE token=? AND expires>?',(hashlib.sha256(token.encode()).hexdigest(),time.time())).fetchone()
            if not row: raise HTTPException(400,'重置链接无效或已过期')
            db.execute('UPDATE web_users SET password=? WHERE id=?',(password_hash(password),row['user_id']))
            db.execute('DELETE FROM web_sessions WHERE user_id=?',(row['user_id'],))
            db.execute('DELETE FROM web_password_resets WHERE user_id=?',(row['user_id'],))
            audit(db,row['user_id'],'account.password_reset',row['user_id'],{})
        return {'ok':True}
