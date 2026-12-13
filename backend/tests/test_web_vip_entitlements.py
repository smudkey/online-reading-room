from datetime import datetime

from fastapi.testclient import TestClient

from test_web_catalog import site
from test_web_membership import membership_client

ENDPOINT='/api/membership/entitlements'


def dt(value):
    return datetime.fromisoformat(value)


def test_ledger_periods_are_consistent_with_month_end_and_revoke_recalculation():
    from app.web_vip_entitlements import resolve_entitlements

    def grant(id,created,months=1,*,revoked_at=None,lifetime=0):
        return {'id':id,'created_at':created,'months':months,'lifetime':lifetime,'revoked_at':revoked_at}

    first=grant('a','2026-01-30T18:00:00+00:00')
    second=grant('b','2026-02-15T12:00:00+00:00')
    later=grant('c','2026-04-04T10:00:00+00:00')
    at=dt('2026-02-20T12:00:00+00:00')
    state,periods=resolve_entitlements([first,second,later],at,include_periods=True)
    assert state['expires_at']=='2026-03-27T18:00:00+00:00'
    assert periods['a']['state']=='active'
    assert periods['b']=={'state':'queued','starts_at':'2026-02-27T18:00:00+00:00','expires_at':state['expires_at']}
    assert periods['c']['state']=='scheduled'
    first['revoked_at']='2026-02-20T12:00:00+00:00'
    state,periods=resolve_entitlements([first,second,later],at,include_periods=True)
    assert periods['a']=={'state':'revoked','starts_at':None,'expires_at':None}
    assert state['expires_at']=='2026-03-15T12:00:00+00:00'
    assert periods['b']['state']=='active'
    assert periods['b']['starts_at']==second['created_at']


def test_renewal_window_uses_beijing_calendar_and_never_prompts_lifetime():
    from app.web_vip_entitlements import renewal_status
    at=dt('2026-07-01T16:30:00+00:00')  # July 2 in Shanghai
    finite={'active':True,'lifetime':False,'expires_at':'2026-07-09T15:00:00+00:00'}
    assert renewal_status(finite,at)=={'status':'expiring','days_remaining':7}
    assert renewal_status({**finite,'expires_at':'2026-07-09T16:00:00+00:00'},at)=={'status':'active','days_remaining':8}
    assert renewal_status({**finite,'expires_at':'2026-07-02T05:30:00+00:00'},at)=={'status':'expiring','days_remaining':0}
    assert renewal_status({**finite,'active':False},at)['status']=='expired'
    assert renewal_status({'active':True,'lifetime':True,'expires_at':None},at)=={'status':'lifetime','days_remaining':None}


def test_reader_ledger_exposes_only_own_public_grant_fields_through_full_app(site):
    _,admin,reader=site
    user=reader.get('/api/me').json()
    url=f"/api/admin/users/{user['id']}/membership"
    admin.post(url,json={'months':1,'note':'PRIVATE_INTERNAL_MEMBERSHIP_NOTE'}).raise_for_status()
    admin.post(url,json={'months':3,'note':'private renewal'}).raise_for_status()
    assert 'renewal' in reader.get('/api/membership').json()
    response=reader.get(ENDPOINT,params={'limit':1})
    assert response.status_code==200 and response.headers['cache-control']=='no-store'
    first=response.json()
    assert first['total']==2 and first['grants'][0]['state']=='queued'
    assert set(first['grants'][0])=={'id','source','order_id','plan_name','months','lifetime','created_at','revoked_at','state','starts_at','expires_at'}
    assert first['grants'][0]['expires_at']==first['membership']['expires_at']
    next_page=reader.get(ENDPOINT,params={'offset':1,'limit':1}).json()
    assert next_page['grants'][0]['state']=='active'
    assert next_page['grants'][0]['id']!=first['grants'][0]['id']
    assert 'PRIVATE_INTERNAL_MEMBERSHIP_NOTE' not in str(next_page)
    assert admin.get(ENDPOINT).json()['grants']==[]
    assert reader.get(ENDPOINT,params={'limit':101}).status_code==422
    with TestClient(reader.app) as guest:
        assert guest.get(ENDPOINT).status_code==401


def test_reader_ledger_links_paid_snapshot_and_preserves_history_after_revoke(tmp_path):
    _,admin,reader=membership_client(tmp_path)
    admin.patch('/api/admin/plans/monthly',json={'enabled':True,'price_cents':500,'name':'历史月度套餐'}).raise_for_status()
    order=reader.post('/api/orders',json={'plan_id':'monthly'}).raise_for_status().json()
    reader.post(f"/api/orders/{order['id']}/submit",json={'reference':'reader-reference'}).raise_for_status()
    admin.post(f"/api/admin/orders/{order['id']}/confirm",json={'payment_reference':'PRIVATE_BANK_ID','received_cents':500,'note':'INTERNAL_RECEIPT'}).raise_for_status()
    admin.patch('/api/admin/plans/monthly',json={'name':'新套餐名'}).raise_for_status()
    response=reader.get(ENDPOINT).raise_for_status()
    row=response.json()['grants'][0]
    assert row['source']=='order' and row['order_id']==order['id'] and row['plan_name']=='历史月度套餐'
    assert 'PRIVATE_BANK_ID' not in response.text and 'INTERNAL_RECEIPT' not in response.text
    admin.post(f"/api/admin/orders/{order['id']}/revoke",json={'note':'reversal noted'}).raise_for_status()
    result=reader.get(ENDPOINT).raise_for_status().json()
    assert result['grants'][0]['state']=='revoked'
    assert not result['membership']['active']


def test_admin_revocation_preview_is_private_and_rejects_stale_ledger(tmp_path):
    _,admin,reader=membership_client(tmp_path)
    user=reader.get('/api/me').json()
    url=f"/api/admin/users/{user['id']}/membership"
    admin.post(url,json={'months':1,'note':'first courtesy'}).raise_for_status()
    grant=admin.get(url).raise_for_status().json()['grants'][0]
    remove=url+'/'+grant['id']
    preview_url=remove+'/preview-revoke'
    assert reader.get(preview_url).status_code==403
    estimate=admin.get(preview_url).raise_for_status().json()
    assert estimate['before']['active'] and not estimate['after']['active']
    admin.post(url,json={'months':3,'note':'new grant'}).raise_for_status()
    assert admin.request('DELETE',remove,json={'note':'would be stale','ledger_revision':estimate['ledger_revision']}).status_code==409
    estimate=admin.get(preview_url).raise_for_status().json()
    assert estimate['after']['active']
    saved=admin.request('DELETE',remove,json={'note':'corrected','ledger_revision':estimate['ledger_revision']}).raise_for_status().json()
    assert saved['membership']==estimate['after']
