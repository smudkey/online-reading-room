from datetime import datetime, timezone
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.storage import Store

def membership_client(tmp_path):
    from app.web_accounts import initialize_web,install_account_routes
    from app.web_membership import install_membership_routes
    store=Store(tmp_path)
    initialize_web(store)
    app=FastAPI()
    install_account_routes(app,store)
    install_membership_routes(app,store)
    admin=TestClient(app)
    token=(tmp_path/'setup-token.txt').read_text().strip()
    assert admin.post('/api/auth/setup',json={'token':token,'password':'Admin-Password-123!'}).status_code==200
    admin.patch('/api/admin/payment-settings',json={'instructions':'Offline settlement for isolated tests'}).raise_for_status()
    reader=TestClient(app)
    assert reader.post('/api/auth/register',json={'username':'reader','email':'reader@example.com','password':'Reader-Password-123!'}).status_code==200
    return store,admin,reader

def test_manual_order_snapshot_idempotent_confirmation_and_revocation(tmp_path):
    store,admin,reader=membership_client(tmp_path)
    assert reader.post('/api/orders',json={'plan_id':'monthly'}).status_code==400
    assert reader.patch('/api/admin/plans/monthly',json={'price_cents':500,'enabled':True}).status_code==403
    assert admin.patch('/api/admin/plans/monthly',json={'price_cents':500,'enabled':True}).status_code==200
    order=reader.post('/api/orders',json={'plan_id':'monthly','price_cents':1}).json()
    assert order['price_cents']==500
    assert admin.patch('/api/admin/plans/monthly',json={'price_cents':700}).status_code==200
    assert reader.post('/api/orders/'+order['id']+'/submit',json={'reference':'bank-reference','note':'received receipt'}).status_code==200
    first=admin.post('/api/admin/orders/'+order['id']+'/confirm',json={'note':'checked bank statement','payment_reference':'bank-reference','received_cents':500})
    assert first.status_code==200
    expiry=reader.get('/api/membership').json()['membership']['expires_at']
    assert admin.post('/api/admin/orders/'+order['id']+'/confirm',json={'note':'retry'}).status_code==200
    assert reader.get('/api/membership').json()['membership']['expires_at']==expiry
    assert len(store.rows('SELECT * FROM web_grants WHERE order_id=?',(order['id'],)))==1
    assert admin.post('/api/admin/orders/'+order['id']+'/revoke',json={'note':'manual refund recorded'}).status_code==200
    assert reader.get('/api/membership').json()['membership']['active'] is False
    assert reader.get('/api/orders').json()[0]['price_cents']==500

def test_natural_month_membership_and_lifetime_recompute(tmp_path):
    from app.web_membership import membership
    store,admin,reader=membership_client(tmp_path)
    user_id=reader.get('/api/me').json()['id']
    store.run('INSERT INTO web_grants(id,user_id,months,lifetime,created_at) VALUES(?,?,?,?,?)',('jan',user_id,1,0,'2026-01-31T12:00:00+00:00'))
    state=membership(store,user_id,at=datetime(2026,2,1,tzinfo=timezone.utc))
    assert state['expires_at']=='2026-02-28T12:00:00+00:00'
    assert state['active'] is True
    assert membership(store,user_id,at=datetime(2026,3,1,tzinfo=timezone.utc))['active'] is False
    assert admin.post('/api/admin/users/'+user_id+'/membership',json={'lifetime':True,'note':'gift'}).status_code==200
    assert reader.get('/api/membership').json()['membership']['lifetime'] is True
    assert admin.delete('/api/admin/users/'+user_id+'/membership',params={'note':'correct gift'}).status_code==200
    assert reader.get('/api/membership').json()['membership']['active'] is False

def test_order_ownership_and_plan_cents_validation(tmp_path):
    store,admin,reader=membership_client(tmp_path)
    for value in (1.5,True,-1,'200'):
        assert admin.patch('/api/admin/plans/monthly',json={'price_cents':value}).status_code==422
    admin.patch('/api/admin/plans/monthly',json={'price_cents':100,'enabled':True})
    order=reader.post('/api/orders',json={'plan_id':'monthly'}).json()
    stranger=TestClient(reader.app)
    stranger.post('/api/auth/register',json={'username':'other','email':'other@example.com','password':'Other-Password-123!'})
    assert stranger.post('/api/orders/'+order['id']+'/submit',json={'reference':'fake'}).status_code==404
    assert admin.post('/api/admin/orders/'+order['id']+'/confirm',json={'note':'not submitted'}).status_code==409


def test_submitted_receipt_is_immutable_and_internal_review_notes_stay_private(tmp_path):
    _, admin, reader = membership_client(tmp_path)
    admin.patch('/api/admin/plans/monthly', json={'price_cents': 100, 'enabled': True})
    order = reader.post('/api/orders', json={'plan_id': 'monthly'}).json()
    url = '/api/orders/' + order['id'] + '/submit'
    receipt = {'reference': 'original-receipt', 'note': 'original-note'}
    assert reader.post(url, json=receipt).status_code == 200
    assert reader.post(url, json=receipt).status_code == 200
    changed = reader.post(url, json={'reference': 'changed-receipt', 'note': 'changed'})
    assert changed.status_code == 409
    confirmed = admin.post('/api/admin/orders/' + order['id'] + '/confirm', json={'note': 'INTERNAL_BANK_REVIEW_NOTE','payment_reference':'settled-receipt','received_cents':100})
    assert confirmed.status_code == 200
    assert 'INTERNAL_BANK_REVIEW_NOTE' not in reader.get('/api/orders').text
    assert 'confirmed_by' not in reader.get('/api/orders').json()[0]
    assert 'INTERNAL_BANK_REVIEW_NOTE' in admin.get('/api/admin/orders').text


def test_natural_month_follows_shanghai_calendar_at_utc_day_boundary():
    from app.web_membership import add_months
    # Jan 31 02:00 in Shanghai is Jan 30 18:00 UTC. One month ends Feb 28
    # 02:00 Shanghai, rather than Mar 1 resulting from a UTC calendar clamp.
    purchase = datetime(2026, 1, 30, 18, tzinfo=timezone.utc)
    assert add_months(purchase, 1) == datetime(2026, 2, 27, 18, tzinfo=timezone.utc)

def test_payment_instructions_remain_text_and_lifetime_prevents_duplicate_purchase(tmp_path):
    store,admin,reader=membership_client(tmp_path)
    instructions='{"bank":"reference"}'
    assert admin.patch('/api/admin/payment-settings',json={'instructions':instructions}).status_code==200
    assert admin.get('/api/admin/payment-settings').json()['instructions']==instructions
    assert reader.get('/api/membership').json()['payment_instructions']==instructions
    user_id=reader.get('/api/me').json()['id']
    assert admin.post('/api/admin/users/'+user_id+'/membership',json={'lifetime':True,'note':'gift'}).status_code==200
    assert admin.patch('/api/admin/plans/monthly',json={'enabled':True,'price_cents':100}).status_code==200
    assert reader.post('/api/orders',json={'plan_id':'monthly'}).status_code==409

def test_order_creation_has_a_per_user_limit(tmp_path):
    store,admin,reader=membership_client(tmp_path)
    assert admin.patch('/api/admin/plans/monthly',json={'enabled':True,'price_cents':100}).status_code==200
    for _ in range(20):
        assert reader.post('/api/orders',json={'plan_id':'monthly'}).status_code==200
    assert reader.post('/api/orders',json={'plan_id':'monthly'}).status_code==429

def test_stacked_renewals_recompute_after_first_grant_revocation(tmp_path):
    from app.web_membership import membership
    store,admin,reader=membership_client(tmp_path)
    user_id=reader.get('/api/me').json()['id']
    store.run('INSERT INTO web_grants(id,user_id,months,lifetime,created_at) VALUES(?,?,?,?,?)',('first',user_id,1,0,'2026-01-31T12:00:00+00:00'))
    store.run('INSERT INTO web_grants(id,user_id,months,lifetime,created_at) VALUES(?,?,?,?,?)',('second',user_id,1,0,'2026-02-15T12:00:00+00:00'))
    at=datetime(2026,2,20,tzinfo=timezone.utc)
    assert membership(store,user_id,at=at)['expires_at']=='2026-03-28T12:00:00+00:00'
    store.run('UPDATE web_grants SET revoked_at=? WHERE id=?',('2026-02-20T12:00:00+00:00','first'))
    assert membership(store,user_id,at=at)['expires_at']=='2026-03-15T12:00:00+00:00'

def test_parallel_confirmations_issue_exactly_one_grant(tmp_path):
    from concurrent.futures import ThreadPoolExecutor
    store,admin,reader=membership_client(tmp_path)
    admin.patch('/api/admin/plans/monthly',json={'enabled':True,'price_cents':100})
    order=reader.post('/api/orders',json={'plan_id':'monthly'}).json()
    reader.post('/api/orders/'+order['id']+'/submit',json={'reference':'bank-tx'})
    cookies=dict(admin.cookies)
    def confirm(_):
        with TestClient(admin.app) as client:
            client.cookies.update(cookies)
            return client.post('/api/admin/orders/'+order['id']+'/confirm',json={'note':'bank checked','payment_reference':'bank-tx','received_cents':100}).status_code
    with ThreadPoolExecutor(max_workers=4) as executor:
        assert list(executor.map(confirm,range(4)))==[200,200,200,200]
    assert len(store.rows('SELECT id FROM web_grants WHERE order_id=?',(order['id'],)))==1
