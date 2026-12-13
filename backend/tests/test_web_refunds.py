import csv
import io
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient

from test_web_catalog import site
from test_web_membership import membership_client


def paid_order(admin, reader, *, price=1200, name='月度会员', ref='pay-1'):
    admin.patch('/api/admin/payment-settings',json={'instructions':'test instructions'}).raise_for_status()
    admin.patch('/api/admin/plans/monthly',json={'enabled':True,'price_cents':price,'name':name}).raise_for_status()
    item=reader.post('/api/orders',json={'plan_id':'monthly'}).raise_for_status().json()
    reader.post('/api/orders/'+item['id']+'/submit',json={'reference':ref}).raise_for_status()
    admin.post('/api/admin/orders/'+item['id']+'/confirm',
               json={'payment_reference':ref,'received_cents':price,'note':'checked payment'}).raise_for_status()
    return item


def refund_url(item):
    return '/api/admin/orders/'+item['id']+'/refunds'


def refund(admin, item, amount, ref, expected=0):
    return admin.post(refund_url(item),json={'amount_cents':amount,'refund_reference':ref,
                    'note':'INTERNAL_REFUND_NOTE','expected_refunded_cents':expected})


def test_partial_and_full_refunds_keep_unrelated_entitlement_and_reader_privacy(site):
    _,admin,reader=site
    order=paid_order(admin,reader)
    user=reader.get('/api/me').json()
    admin.post(f"/api/admin/users/{user['id']}/membership",json={'months':3,'note':'unrelated gift'}).raise_for_status()
    before=reader.get('/api/membership').json()['membership']
    assert reader.get(refund_url(order)).status_code==403
    first=refund(admin,order,500,'Refund-01').raise_for_status().json()
    assert first['refunded_cents']==500 and first['remaining_cents']==700
    assert refund(admin,order,500,' ｒＥＦｕｎｄ-01 ').json()['refund']['id']==first['refund']['id']
    assert reader.get('/api/membership').json()['membership']==before
    assert refund(admin,order,750,'refund-over',expected=500).status_code==422
    assert refund(admin,order,700,'refund-02').status_code==409
    full=refund(admin,order,700,'refund-02',expected=500).raise_for_status().json()
    assert full['remaining_cents']==0 and full['order_status']=='revoked'
    row=reader.get('/api/orders').json()[0]
    assert row['refunded_cents']==1200 and row['refund_count']==2
    assert row['last_refund_at']
    assert 'refund_reference' not in row and 'INTERNAL_REFUND_NOTE' not in str(row)
    after=reader.get('/api/membership').json()['membership']
    assert after['active'] and after['expires_at']<before['expires_at']
    assert {(grant['source'],grant['state']) for grant in reader.get('/api/membership/entitlements').json()['grants']}=={
        ('manual','active'),('order','revoked')}


def test_refund_is_atomic_and_reference_cannot_move_across_orders(tmp_path):
    store,admin,reader=membership_client(tmp_path)
    order=paid_order(admin,reader)
    cookies=dict(admin.cookies)
    def try_refund(ref):
        with TestClient(admin.app) as client:
            client.cookies.update(cookies)
            return refund(client,order,800,ref).status_code
    with ThreadPoolExecutor(max_workers=2) as executor:
        assert sorted(executor.map(try_refund,['race-one','race-two']))==[200,409]
    winner=store.one('SELECT refund_reference FROM web_order_refunds WHERE order_id=?',(order['id'],))['refund_reference']
    second=paid_order(admin,reader,ref='pay-2')
    assert refund(admin,second,800,winner).status_code==409
    assert len(store.rows('SELECT id FROM web_order_refunds'))==1


def test_revoking_access_does_not_invent_refund_and_unpaid_order_cannot_refund(tmp_path):
    _,admin,reader=membership_client(tmp_path)
    order=paid_order(admin,reader)
    admin.post('/api/admin/orders/'+order['id']+'/revoke',json={'note':'corrected access'}).raise_for_status()
    record=admin.get(refund_url(order)).raise_for_status().json()
    assert record['refunded_cents']==0 and record['remaining_cents']==1200 and record['refunds']==[]
    assert reader.get('/api/orders').json()[0]['refunded_cents']==0
    # Once money really is sent back, finance can register it even if access was already revoked.
    refund(admin,order,1200,'actual-later-refund').raise_for_status()
    pending=reader.post('/api/orders',json={'plan_id':'monthly'}).raise_for_status().json()
    assert refund(admin,pending,100,'no-payment').status_code==409


def test_shanghai_reconciliation_lists_money_events_and_safe_csv(tmp_path):
    store,admin,reader=membership_client(tmp_path)
    order=paid_order(admin,reader,name='=SUM(10,20)',ref='pay-2026')
    refund(admin,order,250,'@refund-csv').raise_for_status()
    refund(admin,order,100,'refund-next',expected=250).raise_for_status()
    store.run('UPDATE web_orders SET confirmed_at=? WHERE id=?',('2026-01-31T16:00:00+00:00',order['id']))
    store.run('UPDATE web_order_refunds SET recorded_at=? WHERE refund_reference=?',('2026-02-01T04:30:00+00:00','@refund-csv'))
    store.run('UPDATE web_order_refunds SET recorded_at=? WHERE refund_reference=?',('2026-02-01T16:00:00+00:00','refund-next'))
    url='/api/admin/reconciliation?from=2026-02-01&to=2026-02-01'
    assert reader.get(url).status_code==403
    result=admin.get(url+'&limit=1').raise_for_status().json()
    assert result['totals']=={'received_cents':1200,'refunded_cents':250,'net_cents':950,'received_count':1,'refund_count':1}
    assert result['rows'][0]['kind']=='refund' and result['rows'][0]['cents']==-250
    second=admin.get(url+'&limit=1&offset=1').raise_for_status().json()
    assert second['rows'][0]['kind']=='receipt' and second['total']==2
    response=admin.get(url.replace('reconciliation?','reconciliation.csv?')).raise_for_status()
    assert response.headers['content-type'].startswith('text/csv')
    assert response.headers['cache-control']=='no-store'
    rows=list(csv.reader(io.StringIO(response.content.decode('utf-8-sig'))))
    assert len(rows)==3
    assert any("'=SUM(10,20)" in row for row in rows)
    assert any("'@refund-csv" in row for row in rows)
    assert any('-2.50' in row for row in rows)
    assert admin.get('/api/admin/reconciliation?from=2026-01-01&to=2026-09-10').status_code==422
