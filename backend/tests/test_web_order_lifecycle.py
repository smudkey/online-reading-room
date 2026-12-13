from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient

from test_web_membership import membership_client


def enable(admin, plan='monthly', price=1200):
    admin.patch(f'/api/admin/plans/{plan}', json={'enabled': True, 'price_cents': price}).raise_for_status()


def create(reader, plan='monthly', **extra):
    return reader.post('/api/orders', json={'plan_id': plan, **extra})


def confirm(admin, order_id, reference, amount=1200):
    return admin.post(f'/api/admin/orders/{order_id}/confirm',
                      json={'note': 'Checked deposit ledger', 'payment_reference': reference, 'received_cents': amount})


def test_checkout_requires_payment_setup_and_honors_snapshot_and_quote(tmp_path):
    store, admin, reader = membership_client(tmp_path)
    enable(admin)
    admin.patch('/api/admin/payment-settings', json={'instructions': ''}).raise_for_status()
    assert create(reader).status_code == 409
    assert reader.get('/api/membership').json()['payment_ready'] is False
    admin.patch('/api/admin/payment-settings', json={'instructions': 'Set up for this test'}).raise_for_status()
    quote = reader.get('/api/membership').json()['quotes']['monthly']
    assert quote['starts_at'] < quote['expires_at']
    assert create(reader, expected_price_cents=1150).status_code == 409
    order = create(reader, expected_price_cents=1200).json()
    enable(admin, 'yearly', 8500)
    enable(admin, 'monthly', 1300)
    assert create(reader).json()['id'] == order['id']
    assert create(reader, 'yearly').status_code == 409
    assert reader.get('/api/orders').json()[0]['price_cents'] == 1200
    assert len(store.rows('SELECT id FROM web_orders')) == 1


def test_receipt_return_resubmit_and_close_do_not_activate_member(tmp_path):
    store, admin, reader = membership_client(tmp_path)
    enable(admin)
    order_id = create(reader).json()['id']
    url = f'/api/orders/{order_id}'
    initial = reader.post(url+'/submit', json={'reference': 'wrong-reference'}).raise_for_status().json()
    assert reader.post(url+'/cancel').status_code == 409
    review_url = f'/api/admin/orders/{order_id}'
    assert reader.post(review_url+'/return', json={'message': '补正交易流水号'}).status_code == 403
    returned = admin.post(review_url+'/return', json={'message': '补正交易流水号'})
    assert returned.status_code == 200 and returned.json()['status'] == 'needs_action'
    assert reader.get('/api/orders').json()[0]['review_message'] == '补正交易流水号'
    assert create(reader).status_code == 409
    assert confirm(admin, order_id, 'paid-canonical').status_code == 409
    fixed = reader.post(url+'/submit', json={'reference': 'correct-reference'})
    assert fixed.status_code == 200 and fixed.json()['status'] == 'submitted'
    assert reader.get('/api/orders').json()[0]['review_message'] == ''
    stale = {'note':'Checked old receipt','payment_reference':'old-id','received_cents':1200,
             'receipt_submitted_at':initial['submitted_at']}
    assert admin.post(review_url+'/confirm',json=stale).status_code==409
    assert admin.post(review_url+'/close', json={'message': '核对后确认未到账'}).json()['status'] == 'cancelled'
    assert reader.get('/api/membership').json()['membership']['active'] is False
    assert len(store.rows("SELECT id FROM web_audit WHERE action='order.submitted'")) == 2
    assert create(reader).status_code == 200


def test_verified_transaction_cannot_grant_twice_and_amount_must_match(tmp_path):
    store, admin, reader = membership_client(tmp_path)
    enable(admin)
    first = create(reader).json()['id']
    reader.post(f'/api/orders/{first}/submit', json={'reference': 'receipt-one'}).raise_for_status()
    assert confirm(admin, first, 'bank-0048', 1188).status_code == 422
    assert confirm(admin, first, ' BANK-0048 ').status_code == 200
    second = create(reader).json()['id']
    reader.post(f'/api/orders/{second}/submit', json={'reference': 'receipt-two'}).raise_for_status()
    assert confirm(admin, second, 'ｂａｎｋ-0048').status_code == 409
    assert len(store.rows('SELECT id FROM web_grants')) == 1
    assert 'payment_reference' not in reader.get('/api/orders').json()[0]


def test_parallel_creation_reuses_one_open_order(tmp_path):
    _, admin, reader = membership_client(tmp_path)
    enable(admin)
    cookies = dict(reader.cookies)
    def buy(_):
        with TestClient(reader.app) as client:
            client.cookies.update(cookies)
            return create(client).raise_for_status().json()['id']
    with ThreadPoolExecutor(max_workers=4) as executor:
        assert len(set(executor.map(buy, range(4)))) == 1


def test_manual_grants_are_revoked_individually_without_reversing_paid_order(tmp_path):
    _, admin, reader = membership_client(tmp_path)
    user_id = reader.get('/api/me').json()['id']
    enable(admin)
    order = create(reader).json()
    reader.post(f"/api/orders/{order['id']}/submit", json={'reference': 'submitted-bank-proof'}).raise_for_status()
    confirm(admin, order['id'], 'verified-bank-proof').raise_for_status()
    renewal=reader.get('/api/membership').json()
    assert renewal['quotes']['monthly']['starts_at']==renewal['membership']['expires_at']
    url = f'/api/admin/users/{user_id}/membership'
    admin.post(url, json={'lifetime': True, 'note': 'Manual courtesy'}).raise_for_status()
    grants = admin.get(url).raise_for_status().json()['grants']
    gift = next(grant for grant in grants if grant['source'] == 'manual')
    purchase = next(grant for grant in grants if grant['source'] == 'order')
    assert admin.request('DELETE', url+'/'+purchase['id'], json={'note': 'attempt'}).status_code == 409
    restored = admin.request('DELETE', url+'/'+gift['id'], json={'note': 'Correct mistaken grant'}).raise_for_status().json()
    assert restored['membership']['active'] and not restored['membership']['lifetime']
    assert reader.get('/api/orders').json()[0]['status'] == 'paid'
    admin.request('DELETE', url, json={'note': 'legacy clear'}).raise_for_status()
    assert reader.get('/api/orders').json()[0]['status'] == 'paid'


def test_legacy_paid_order_survives_additive_ledger_migration(tmp_path):
    from app.web_accounts import initialize_web
    store,admin,reader=membership_client(tmp_path)
    enable(admin)
    order_id=create(reader).json()['id']
    reader.post(f'/api/orders/{order_id}/submit',json={'reference':'legacy'}).raise_for_status()
    confirm(admin,order_id,'legacy-verified').raise_for_status()
    original=reader.get('/api/membership').json()['membership']
    with store.db() as db:
        db.execute('DROP INDEX web_orders_payment_reference')
        for column in ('review_message','reviewed_at','payment_reference','payment_reference_key'):
            db.execute(f'ALTER TABLE web_orders DROP COLUMN {column}')
    initialize_web(store)
    initialize_web(store)
    assert reader.get('/api/membership').json()['membership']==original
    order=reader.get('/api/orders').json()[0]
    assert order['id']==order_id and order['status']=='paid' and order['price_cents']==1200
    assert order['review_message']==''
