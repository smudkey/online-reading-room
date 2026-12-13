import re

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.storage import Store
from app.web_accounts import initialize_web, install_account_routes


@pytest.fixture
def account_site(tmp_path):
    store = Store(tmp_path)
    initialize_web(store)
    app = FastAPI()
    install_account_routes(app, store)
    with TestClient(app) as client:
        yield store, client


def signup(client):
    response = client.post('/api/auth/register', json={'username': 'alice', 'email': 'alice@example.com', 'password': 'Long-original-password!'})
    assert response.status_code == 200, response.text
    return response.json()


def test_cookie_configuration_and_password_floor(account_site, monkeypatch):
    _, client = account_site
    monkeypatch.setenv('COOKIE_SECURE', '1')
    response = client.post('/api/auth/register', json={'username': 'alice', 'email': 'alice@example.com', 'password': 'Long-original-password!'})
    assert response.status_code == 200
    assert 'Secure' in response.headers['set-cookie']
    response = client.post('/api/auth/register', json={'username': 'bob', 'email': 'bob@example.com', 'password': 'short-pass!'})
    assert response.status_code == 422


def test_password_reset_email_matches_frontend_and_is_single_use(account_site, monkeypatch):
    store, client = account_site
    signup(client)
    delivered = []

    class Mail:
        def __init__(self, *args, **kwargs): pass
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def starttls(self, context=None):
            assert context is not None
        def send_message(self, message): delivered.append(message)

    monkeypatch.setattr('app.web_mail.smtplib.SMTP', Mail)
    for key, value in {'SMTP_HOST': 'mail.example.com', 'SMTP_FROM': 'reader@example.com', 'PUBLIC_BASE_URL': 'https://reader.example.com'}.items():
        monkeypatch.setenv(key, value)
    response = client.post('/api/auth/forgot-password', json={'email': 'alice@example.com'})
    assert response.status_code == 200
    assert 'token' not in response.text
    body = delivered[0].get_content()
    match = re.search(r'https://reader.example.com/#/reset\?token=([^\s]+)', body)
    assert match, body
    token = match[1]
    response = client.post('/api/auth/reset-password', json={'token': token, 'password': 'New-long-password-2026!'})
    assert response.status_code == 200
    assert client.get('/api/me').status_code == 401
    assert client.post('/api/auth/reset-password', json={'token': token, 'password': 'Another-password-2026!'}).status_code == 400
    assert client.post('/api/auth/login', json={'username': 'alice', 'password': 'New-long-password-2026!'}).status_code == 200


def test_login_is_rate_limited(account_site):
    _, client = account_site
    signup(client)
    codes = [client.post('/api/auth/login', json={'username': 'alice', 'password': 'wrong'}).status_code for _ in range(12)]
    assert 429 in codes


def test_concurrent_password_change_cannot_issue_old_credential_session(account_site, monkeypatch):
    store, client = account_site
    signup(client)
    client.post('/api/auth/logout')
    from app import web_accounts
    original = web_accounts.password_matches

    def concurrent_change(password, encoded):
        correct = original(password, encoded)
        store.run('UPDATE web_users SET password=? WHERE username=?', (web_accounts.password_hash('Different-long-password!'), 'alice'))
        return correct

    monkeypatch.setattr(web_accounts, 'password_matches', concurrent_change)
    response = client.post('/api/auth/login', json={'username': 'alice', 'password': 'Long-original-password!'})
    assert response.status_code == 401
    assert client.get('/api/me').status_code == 401


def test_non_ascii_setup_code_is_a_normal_rejection(account_site):
    _, client = account_site
    response = client.post('/api/auth/setup', json={'token': '错误设置码', 'password': 'Long-original-password!'})
    assert response.status_code == 403
