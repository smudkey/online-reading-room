import re
import smtplib

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


SEND = '/api/auth/register/email-code'
REGISTER = '/api/auth/register'
EMAIL = 'reader@example.com'


@pytest.fixture
def signup(tmp_path, monkeypatch):
    settings = {'REGISTRATION_EMAIL_VERIFICATION':'1','SMTP_HOST':'smtp.example.test','SMTP_PORT':'465',
                'SMTP_SSL':'1','SMTP_FROM':'sender@example.test','SMTP_USERNAME':'sender@example.test',
                'SMTP_PASSWORD':'test-client-authorization-code'}
    for key, value in settings.items():
        monkeypatch.setenv(key, value)
    sent = []

    class Mail:
        def __init__(self, host, port, **kwargs):
            assert (host, port) == ('smtp.example.test', 465)
            assert kwargs['context'].check_hostname

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            pass

        def login(self, username, password):
            assert (username, password) == (settings['SMTP_USERNAME'], settings['SMTP_PASSWORD'])

        def send_message(self, message):
            sent.append(message)

    monkeypatch.setattr(smtplib, 'SMTP_SSL', Mail)
    app = create_app(tmp_path/'data', [], False)
    with TestClient(app, headers={'X-Requested-With':'NASReader'}) as client:
        yield client, sent


def register(client, code=None, email=EMAIL):
    payload = {'username':'reader','email':email,'password':'Reader-Password-123!'}
    if code is not None:
        payload['email_code'] = code
    return client.post(REGISTER, json=payload)


def send(client, email=EMAIL):
    return client.post(SEND, json={'email': email})


def extract(message):
    return re.search(r'(?<!\d)\d{6}(?!\d)', message.get_content()).group()


def test_smtp_ssl_registration_binds_code_to_email_and_consumes_it(signup):
    client, sent = signup
    status = client.get('/api/auth/status').json()
    assert status['registration_email_required'] is True and status['registration_email_ready'] is True
    assert register(client).status_code == 422
    assert send(client, 'bad-address').status_code == 422
    response = send(client, ' Reader@Example.com ')
    assert response.status_code == 200 and len(sent) == 1
    assert response.json() == {'ok':True,'retry_after':60,'expires_in':600}
    assert sent[0]['To'] == EMAIL
    code = extract(sent[0])
    assert 'reader_session' not in client.cookies
    assert send(client).status_code == 429 and len(sent) == 1
    assert register(client, code, 'someone@example.com').status_code == 400
    assert register(client, str((int(code)+1)%1_000_000).zfill(6)).status_code == 400
    assert register(client, code).json()['user']['email'] == EMAIL
    assert register(client, code).status_code == 400


def test_expired_superseded_and_locked_codes_are_rejected(signup, monkeypatch):
    from app import web_registration

    client, sent = signup
    tick = [1_000_000.]
    monkeypatch.setattr(web_registration, 'clock', lambda: tick[0])
    codes = iter([123456, 234567, 345678])
    monkeypatch.setattr(web_registration, 'new_code', lambda: str(next(codes)))
    assert send(client).status_code == 200
    tick[0] += 601
    assert register(client, extract(sent[-1])).status_code == 400
    assert send(client).status_code == 200
    previous = extract(sent[-1])
    tick[0] += 61
    assert send(client).status_code == 200
    for _ in range(5):
        assert register(client, previous).status_code == 400
    assert register(client, extract(sent[-1])).status_code == 400
    assert client.get('/api/auth/status').json()['authenticated'] is False


def test_required_verification_fails_closed_when_mail_is_not_configured(signup, monkeypatch):
    client, sent = signup
    monkeypatch.delenv('SMTP_PASSWORD')
    assert client.get('/api/auth/status').json()['registration_email_ready'] is False
    assert send(client).status_code == register(client).status_code == 503
    assert not sent
