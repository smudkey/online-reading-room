from pathlib import Path
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.storage import Store

def test_accounts_registration_isolated_and_password_change_revokes_sessions(tmp_path):
    from app.web_accounts import initialize_web, install_account_routes
    store = Store(tmp_path)
    initialize_web(store)
    app = FastAPI()
    install_account_routes(app, store)
    client = TestClient(app)
    response = client.post('/api/auth/register', json={'username':'alice','email':'alice@example.com','password':'Strong-Password-123!','role':'admin'})
    assert response.status_code == 200
    assert response.json()['user']['role'] == 'reader'
    old = client.cookies.get('reader_session')
    assert old
    assert client.post('/api/auth/change-password', json={'current_password':'Strong-Password-123!','new_password':'Changed-Password-123!'}).status_code == 200
    client.cookies.set('reader_session', old)
    assert client.get('/api/me').status_code == 401
    assert client.post('/api/auth/login', json={'username':'alice','password':'Changed-Password-123!'}).status_code == 200
    assert 'password' not in client.get('/api/me').json()

def test_setup_and_password_reset_fail_closed(tmp_path, monkeypatch):
    from app.web_accounts import initialize_web, install_account_routes
    monkeypatch.delenv('SMTP_HOST', raising=False)
    store=Store(tmp_path)
    initialize_web(store)
    app=FastAPI()
    install_account_routes(app,store)
    client=TestClient(app)
    assert client.post('/api/auth/setup',json={'token':'wrong','password':'long-password123'}).status_code == 403
    token=(tmp_path/'setup-token.txt').read_text().strip()
    response=client.post('/api/auth/setup',json={'token':token,'password':'long-password123'})
    assert response.status_code==200
    assert response.json()['user']['role']=='admin'
    assert client.post('/api/auth/setup',json={'token':token,'password':'long-password123'}).status_code==409
    response=client.post('/api/auth/forgot-password',json={'email':'nobody@example.com'})
    assert response.status_code==503
    assert 'token' not in response.json()
