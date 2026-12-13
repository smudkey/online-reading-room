"""Manual payment orders and audited membership grants; no payment gateway is connected."""
import secrets
from collections import defaultdict
from datetime import datetime, timezone
from fastapi import Body, HTTPException, Query, Request, Response
from .web_accounts import audit, rate_limit, require_admin, require_user, text_field, timestamp
from .web_order_lifecycle import OPEN_STATUSES, payment_instructions, verified_reference_key
from .web_reconciliation import install_reconciliation_routes
from .web_refunds import ORDER_WITH_REFUND_SUMMARY, install_refund_routes
from .web_vip_entitlements import (add_months, as_datetime, entitlement_history, entitlement_revision,
                                   entitlement_rows, renewal_status, resolve_entitlements)

def membership(store,user_id,at=None,*,db=None):
    at=at or datetime.now(timezone.utc)
    if at.tzinfo is None: at=at.replace(tzinfo=timezone.utc)
    query='SELECT * FROM web_grants WHERE user_id=? AND revoked_at IS NULL ORDER BY created_at,id'
    grants=db.execute(query,(user_id,)) if db is not None else store.rows(query,(user_id,))
    return resolve_entitlements(grants,at)[0]


def membership_map(db):
    grants=defaultdict(list)
    for grant in db.execute('SELECT * FROM web_grants WHERE revoked_at IS NULL ORDER BY user_id,created_at,id'):
        grants[grant['user_id']].append(grant)
    at=datetime.now(timezone.utc)
    return {user_id:resolve_entitlements(group,at)[0] for user_id,group in grants.items()}

def plan_json(row):
    return {**dict(row),'enabled':bool(row['enabled']),'lifetime':bool(row['lifetime'])}

def order_json(row,admin=False):
    value={**dict(row),'lifetime':bool(row['lifetime'])}
    value.pop('payment_reference_key',None)
    if not admin:
        value.pop('confirmed_by',None)
        value.pop('admin_note',None)
        value.pop('payment_reference',None)
    return value


def plan_quotes(plans, state, at):
    if state['lifetime']:
        return {}
    existing = as_datetime(state['expires_at']) if state['active'] and state['expires_at'] else at
    result = {}
    for plan in plans:
        if plan['enabled'] and plan['price_cents'] > 0:
            start = at if plan['lifetime'] else max(at, existing)
            end = None if plan['lifetime'] else add_months(start, plan['months']).isoformat()
            result[plan['id']] = {'starts_at': start.isoformat(), 'expires_at': end}
    return result

def integer(value,label,minimum=0,maximum=100000000):
    if type(value) is not int or not minimum<=value<=maximum:
        raise HTTPException(422,f'{label} 需要 {minimum} 至 {maximum} 的整数')
    return value

def note_body(body,required=False):
    note=text_field(body or {},'note',2000)
    if required and not note:
        raise HTTPException(422,'请填写核验依据或操作原因')
    return note

def install_membership_routes(app,store):
    install_refund_routes(app,store)
    install_reconciliation_routes(app,store)

    def user_exists(db,user_id):
        if not db.execute('SELECT id FROM web_users WHERE id=?',(user_id,)).fetchone():
            raise HTTPException(404,'用户不存在')

    def get_order(db,order_id,user_id=None):
        row=db.execute(ORDER_WITH_REFUND_SUMMARY+' WHERE o.id=?'+(' AND o.user_id=?' if user_id else ''),(order_id,user_id) if user_id else (order_id,)).fetchone()
        if not row: raise HTTPException(404,'订单不存在')
        return row

    @app.get('/api/membership')
    def mine(request:Request,response:Response):
        user=require_user(store,request)
        at=datetime.now(timezone.utc)
        with store.db() as db:
            db.execute('BEGIN')
            plans=[plan_json(row) for row in db.execute('SELECT * FROM web_plans ORDER BY lifetime,months')]
            instructions=payment_instructions(db)
            state=membership(store,user['id'],at=at,db=db)
        response.headers['Cache-Control']='no-store'
        return {'membership':state,'plans':plans,'payment_instructions':instructions,
                'payment_ready':bool(instructions),'quotes':plan_quotes(plans,state,at),
                'renewal':renewal_status(state,at)}

    @app.get('/api/membership/entitlements')
    def my_entitlements(request:Request,response:Response,offset:int=Query(0,ge=0),limit:int=Query(12,ge=1,le=100)):
        user=require_user(store,request)
        with store.db() as db:
            rows=entitlement_rows(db,user['id'])
        response.headers['Cache-Control']='no-store'
        return entitlement_history(rows,datetime.now(timezone.utc),offset=offset,limit=limit)

    @app.post('/api/orders')
    def create_order(body:dict,request:Request):
        user=require_user(store,request)
        plan_id=text_field(body,'plan_id',64)
        expected=integer(body['expected_price_cents'],'预计价格',1) if 'expected_price_cents' in body else None
        rate_limit(store,request,'order-create',user['id'],limit=20,window=3600)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            if db.execute('SELECT id FROM web_grants WHERE user_id=? AND lifetime=1 AND revoked_at IS NULL AND created_at<=?',(user['id'],timestamp())).fetchone():
                raise HTTPException(409,'您已拥有终身会员，无需重复购买')
            active=db.execute("""SELECT id,plan_id,status,price_cents FROM web_orders WHERE user_id=?
                AND status IN (?,?,?) ORDER BY created_at DESC,id LIMIT 1""",(user['id'],*OPEN_STATUSES)).fetchone()
            if active:
                if active['plan_id']==plan_id and active['status']=='pending':
                    if expected is not None and expected!=active['price_cents']:
                        raise HTTPException(409,'已有同一套餐的待处理订单，请按该订单显示的价格核对')
                    return order_json(get_order(db,active['id'],user['id']))
                raise HTTPException(409,'已有待处理会员订单，请先处理该订单')
            plan=db.execute('SELECT * FROM web_plans WHERE id=?',(plan_id,)).fetchone()
            if not plan or not plan['enabled'] or plan['price_cents']<=0:
                raise HTTPException(400,'该套餐尚未开放购买')
            if not payment_instructions(db):
                raise HTTPException(409,'书库尚未配置收款说明，暂不能创建订单')
            if expected is not None and expected!=plan['price_cents']:
                raise HTTPException(409,'套餐价格已更新，请刷新后核对新价格')
            order_id=secrets.token_hex(16)
            db.execute('INSERT INTO web_orders(id,user_id,plan_id,plan_name,months,lifetime,price_cents,created_at) VALUES(?,?,?,?,?,?,?,?)',(order_id,user['id'],plan['id'],plan['name'],plan['months'],plan['lifetime'],plan['price_cents'],timestamp()))
            audit(db,user['id'],'order.created',order_id,{'plan_id':plan['id'],'price_cents':plan['price_cents']})
            return order_json(get_order(db,order_id))

    @app.get('/api/orders')
    def orders(request:Request,response:Response):
        user=require_user(store,request)
        response.headers['Cache-Control']='no-store'
        return [order_json(row) for row in store.rows(ORDER_WITH_REFUND_SUMMARY+' WHERE o.user_id=? ORDER BY o.created_at DESC,o.id',(user['id'],))]

    @app.post('/api/orders/{order_id}/submit')
    def submit(order_id:str,body:dict,request:Request):
        user=require_user(store,request)
        reference=text_field(body,'reference',500)
        note=note_body(body)
        if not reference and not note: raise HTTPException(422,'请填写付款凭证编号或备注')
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            order=get_order(db,order_id,user['id'])
            if order['status'] not in OPEN_STATUSES: raise HTTPException(409,'当前订单不可提交')
            if order['status']=='submitted':
                if order['reference']==reference and order['note']==note:return order_json(order)
                raise HTTPException(409,'凭证已进入核验，不能修改。请联系管理员退回后再补交。')
            db.execute("""UPDATE web_orders SET status='submitted',reference=?,note=?,submitted_at=?,
                review_message='',reviewed_at=NULL WHERE id=?""",(reference,note,timestamp(),order_id))
            audit(db,user['id'],'order.submitted',order_id,{'reference':reference,'note':note})
            return order_json(get_order(db,order_id))

    @app.post('/api/orders/{order_id}/cancel')
    def cancel(order_id:str,request:Request):
        user=require_user(store,request)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            order=get_order(db,order_id,user['id'])
            if order['status']=='cancelled': return order_json(order)
            if order['status']!='pending': raise HTTPException(409,'已提交过的订单由管理员处理，请联系管理员')
            db.execute("UPDATE web_orders SET status='cancelled' WHERE id=?",(order_id,))
            audit(db,user['id'],'order.cancelled',order_id,{})
            return order_json(get_order(db,order_id))

    @app.get('/api/admin/overview')
    def overview(request:Request):
        require_admin(store,request)
        with store.db() as db:
            db.execute('BEGIN')
            states=membership_map(db)
            return {'users':db.execute('SELECT count(*) FROM web_users').fetchone()[0],
                    'active_members':sum(1 for state in states.values() if state['active']),
                    'pending_orders':db.execute("SELECT count(*) FROM web_orders WHERE status='submitted'").fetchone()[0],
                    'paid_orders':db.execute("SELECT count(*) FROM web_orders WHERE status='paid'").fetchone()[0],
                    'books':db.execute('SELECT count(*) FROM books').fetchone()[0]}

    @app.get('/api/admin/users')
    def users(request:Request):
        require_admin(store,request)
        with store.db() as db:
            db.execute('BEGIN')
            rows=db.execute('SELECT id,username,email,role,status,created FROM web_users ORDER BY created DESC,id').fetchall()
            states=membership_map(db)
        default={'active':False,'lifetime':False,'expires_at':None}
        return [{**dict(row),'membership':states.get(row['id'],default)} for row in rows]

    @app.get('/api/admin/orders')
    def admin_orders(request:Request,response:Response):
        require_admin(store,request)
        response.headers['Cache-Control']='no-store'
        return [order_json(row,admin=True) for row in store.rows(ORDER_WITH_REFUND_SUMMARY+' ORDER BY o.created_at DESC,o.id')]

    def review_order(order_id, body, request, *, target):
        admin=require_admin(store,request)
        message=text_field(body,'message',500)
        if len(message)<2:
            raise HTTPException(422,'请填写至少 2 个字符的说明，此内容将发给读者')
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            order=get_order(db,order_id)
            if order['status']==target and order['review_message']==message:
                return order_json(order,admin=True)
            allowed=('submitted',) if target=='needs_action' else OPEN_STATUSES
            if order['status'] not in allowed:
                raise HTTPException(409,'订单状态已变更，请刷新后再核验')
            if 'receipt_submitted_at' in body and body['receipt_submitted_at']!=order['submitted_at']:
                raise HTTPException(409,'凭证已更新，请刷新后重新核对')
            db.execute('UPDATE web_orders SET status=?,review_message=?,reviewed_at=? WHERE id=?',
                       (target,message,timestamp(),order_id))
            audit(db,admin['id'],'order.returned' if target=='needs_action' else 'order.closed',order_id,{'message':message})
            return order_json(get_order(db,order_id),admin=True)

    @app.post('/api/admin/orders/{order_id}/return')
    def return_receipt(order_id:str,body:dict,request:Request):
        return review_order(order_id,body,request,target='needs_action')

    @app.post('/api/admin/orders/{order_id}/close')
    def close_order(order_id:str,body:dict,request:Request):
        return review_order(order_id,body,request,target='cancelled')

    @app.post('/api/admin/orders/{order_id}/confirm')
    def confirm(order_id:str,body:dict,request:Request):
        admin=require_admin(store,request)
        note=note_body(body,required=True)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            order=get_order(db,order_id)
            if order['status']=='paid': return order_json(order,admin=True)
            if order['status']!='submitted': raise HTTPException(409,'只能确认已提交的订单')
            if 'receipt_submitted_at' in body and body['receipt_submitted_at']!=order['submitted_at']:
                raise HTTPException(409,'凭证已更新，请刷新后重新核对')
            reference=text_field(body,'payment_reference',500)
            key=verified_reference_key(reference)
            if not key:
                raise HTTPException(422,'填写银行或收款渠道记录的实际到账流水号')
            received=integer(body.get('received_cents'),'实际到账金额',1)
            if received!=order['price_cents']:
                raise HTTPException(422,'实际到账金额与订单金额不符，请联系读者核对')
            if db.execute('SELECT id FROM web_orders WHERE payment_reference_key=?',(key,)).fetchone():
                raise HTTPException(409,'该到账流水号已用于核销，请核对收款记录')
            created=timestamp()
            if membership(store,order['user_id'],at=as_datetime(created),db=db)['lifetime']:
                raise HTTPException(409,'读者已是终身会员，请先处理该笔款项，再关闭订单')
            db.execute("""UPDATE web_orders SET status='paid',confirmed_at=?,confirmed_by=?,admin_note=?,
                payment_reference=?,payment_reference_key=? WHERE id=?""",(created,admin['id'],note,reference,key,order_id))
            db.execute('INSERT INTO web_grants(id,user_id,order_id,months,lifetime,created_at,actor_id,note) VALUES(?,?,?,?,?,?,?,?)',(secrets.token_hex(16),order['user_id'],order_id,order['months'],order['lifetime'],created,admin['id'],note))
            audit(db,admin['id'],'order.confirmed',order_id,{'note':note,'reference':order['reference'],
                  'payment_reference':reference,'received_cents':received})
            return order_json(get_order(db,order_id),admin=True)

    @app.post('/api/admin/orders/{order_id}/revoke')
    def revoke(order_id:str,body:dict,request:Request):
        admin=require_admin(store,request)
        note=note_body(body,required=True)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            order=get_order(db,order_id)
            if order['status']=='revoked': return order_json(order,admin=True)
            if order['status']!='paid': raise HTTPException(409,'只能撤销已确认收款的订单')
            revoked=timestamp()
            db.execute("UPDATE web_orders SET status='revoked',revoked_at=?,admin_note=? WHERE id=?",(revoked,note,order_id))
            db.execute('UPDATE web_grants SET revoked_at=? WHERE order_id=? AND revoked_at IS NULL',(revoked,order_id))
            audit(db,admin['id'],'order.revoked',order_id,{'note':note,'refund_recorded':False})
            return order_json(get_order(db,order_id),admin=True)

    @app.get('/api/admin/plans')
    def plans(request:Request):
        require_admin(store,request)
        return [plan_json(row) for row in store.rows('SELECT * FROM web_plans ORDER BY lifetime,months')]

    @app.patch('/api/admin/plans/{plan_id}')
    def patch_plan(plan_id:str,body:dict,request:Request):
        admin=require_admin(store,request)
        if set(body)-{'name','price_cents','enabled'}: raise HTTPException(422,'只能修改套餐名称、价格和销售开关')
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            plan=db.execute('SELECT * FROM web_plans WHERE id=?',(plan_id,)).fetchone()
            if not plan: raise HTTPException(404,'套餐不存在')
            name=text_field(body,'name',100) if 'name' in body else plan['name']
            if not name: raise HTTPException(422,'套餐名称不能为空')
            price=integer(body['price_cents'],'price_cents') if 'price_cents' in body else plan['price_cents']
            enabled=body.get('enabled',bool(plan['enabled']))
            if type(enabled) is not bool: raise HTTPException(422,'enabled 需要布尔值')
            if enabled and price<=0: raise HTTPException(422,'开放购买前请填写正整数分价格')
            db.execute('UPDATE web_plans SET name=?,price_cents=?,enabled=? WHERE id=?',(name,price,int(enabled),plan_id))
            audit(db,admin['id'],'plan.updated',plan_id,{'name':name,'price_cents':price,'enabled':enabled})
            return plan_json(db.execute('SELECT * FROM web_plans WHERE id=?',(plan_id,)).fetchone())

    @app.get('/api/admin/payment-settings')
    def payment_settings(request:Request):
        require_admin(store,request)
        row=store.one("SELECT value AS instructions FROM web_settings WHERE key='payment_instructions'")
        return {'instructions':row['instructions'] if row else ''}

    @app.patch('/api/admin/payment-settings')
    def patch_payment_settings(body:dict,request:Request):
        admin=require_admin(store,request)
        instructions=text_field(body,'instructions',10000)
        with store.db() as db:
            db.execute("INSERT INTO web_settings VALUES('payment_instructions',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",(instructions,))
            audit(db,admin['id'],'payment_settings.updated','payment_instructions',{'instructions':instructions})
        return {'instructions':instructions}

    @app.post('/api/admin/users/{user_id}/membership')
    def grant_membership(user_id:str,body:dict,request:Request):
        admin=require_admin(store,request)
        note=note_body(body,required=True)
        lifetime=body.get('lifetime',False)
        if type(lifetime) is not bool: raise HTTPException(422,'lifetime 需要布尔值')
        months=integer(body.get('months',0),'months',0,1200)
        if lifetime and months or not lifetime and not months: raise HTTPException(422,'请选择正整数月数或终身会员')
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            user_exists(db,user_id)
            if membership(store,user_id,db=db)['lifetime']:
                raise HTTPException(409,'该读者已是终身会员，无需添加权益')
            grant_id=secrets.token_hex(16)
            db.execute('INSERT INTO web_grants(id,user_id,months,lifetime,created_at,actor_id,note) VALUES(?,?,?,?,?,?,?)',(grant_id,user_id,months,int(lifetime),timestamp(),admin['id'],note))
            audit(db,admin['id'],'membership.granted',user_id,{'grant_id':grant_id,'months':months,'lifetime':lifetime,'note':note})
        return {'membership':membership(store,user_id)}

    @app.get('/api/admin/users/{user_id}/membership')
    def read_membership_grants(user_id:str,request:Request):
        require_admin(store,request)
        with store.db() as db:
            db.execute('BEGIN')
            user_exists(db,user_id)
            rows=entitlement_rows(db,user_id,admin=True)
        return entitlement_history(rows,datetime.now(timezone.utc),admin=True)

    @app.get('/api/admin/users/{user_id}/membership/{grant_id}/preview-revoke')
    def preview_revoke_grant(user_id:str,grant_id:str,request:Request,response:Response):
        require_admin(store,request)
        with store.db() as db:
            rows=entitlement_rows(db,user_id)
        grant=next((row for row in rows if row['id']==grant_id),None)
        if not grant:
            raise HTTPException(404,'权益记录不存在')
        if grant['order_id'] or grant['revoked_at']:
            raise HTTPException(409,'仅可在这里撤销尚未撤销的手动赠送')
        at=datetime.now(timezone.utc)
        response.headers['Cache-Control']='no-store'
        return {'before':resolve_entitlements(rows,at)[0],
                'after':resolve_entitlements((row for row in rows if row['id']!=grant_id),at)[0],
                'ledger_revision':entitlement_revision(rows)}

    @app.delete('/api/admin/users/{user_id}/membership/{grant_id}')
    def revoke_one_grant(user_id:str,grant_id:str,request:Request,body:dict=Body(default=None)):
        admin=require_admin(store,request)
        note=note_body(body,required=True)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            grant=db.execute('SELECT * FROM web_grants WHERE user_id=? AND id=?',(user_id,grant_id)).fetchone()
            if not grant:
                raise HTTPException(404,'权益记录不存在')
            if grant['order_id']:
                raise HTTPException(409,'付费权益请从订单核验中按订单处理')
            if not grant['revoked_at']:
                if body and 'ledger_revision' in body and body['ledger_revision']!=entitlement_revision(entitlement_rows(db,user_id)):
                    raise HTTPException(409,'权益记录已发生变化，请返回并重新查看撤销影响')
                db.execute('UPDATE web_grants SET revoked_at=? WHERE id=?',(timestamp(),grant_id))
                audit(db,admin['id'],'membership.manual_revoked',user_id,{'grant_id':grant_id,'note':note})
        return {'membership':membership(store,user_id)}

    @app.delete('/api/admin/users/{user_id}/membership')
    def revoke_membership(user_id:str,request:Request,body:dict=Body(default=None)):
        admin=require_admin(store,request)
        note=note_body(body or {'note':request.query_params.get('note','')},required=True)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            user_exists(db,user_id)
            revoked=timestamp()
            db.execute('UPDATE web_grants SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL AND order_id IS NULL',(revoked,user_id))
            audit(db,admin['id'],'membership.manual_revoked_all',user_id,{'note':note})
        return {'membership':membership(store,user_id)}
