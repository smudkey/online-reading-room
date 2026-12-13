"""Records confirmed offline refunds without initiating a payment transaction."""
import secrets

from fastapi import HTTPException, Request, Response

from .web_accounts import audit, require_admin, text_field, timestamp
from .web_order_lifecycle import verified_reference_key


ORDER_WITH_REFUND_SUMMARY = """SELECT o.*,u.username,
    COALESCE((SELECT sum(amount_cents) FROM web_order_refunds WHERE order_id=o.id),0) AS refunded_cents,
    (SELECT count(*) FROM web_order_refunds WHERE order_id=o.id) AS refund_count,
    (SELECT max(recorded_at) FROM web_order_refunds WHERE order_id=o.id) AS last_refund_at
    FROM web_orders o JOIN web_users u ON u.id=o.user_id"""

_REFUND_FIELDS = 'id,order_id,amount_cents,refund_reference,recorded_at,note'


def _paid_order(db, order_id):
    row=db.execute(ORDER_WITH_REFUND_SUMMARY+' WHERE o.id=?',(order_id,)).fetchone()
    if not row:
        raise HTTPException(404,'订单不存在')
    if row['status'] not in ('paid','revoked') or not row['confirmed_at']:
        raise HTTPException(409,'只有核验过收款的订单可以登记退款')
    return row


def _refund_summary(order):
    return {
        'order_id':order['id'], 'order_status':order['status'], 'plan_name':order['plan_name'],
        'username':order['username'], 'price_cents':order['price_cents'], 'refunded_cents':order['refunded_cents'],
        'remaining_cents':order['price_cents']-order['refunded_cents'],
    }


def _cents(value, label, minimum):
    if type(value) is not int or not minimum<=value<=100000000:
        raise HTTPException(422,f'{label}必须为有效的整数分金额')
    return value


def install_refund_routes(app, store):
    @app.get('/api/admin/orders/{order_id}/refunds')
    def refund_history(order_id:str,request:Request,response:Response):
        require_admin(store,request)
        with store.db() as db:
            db.execute('BEGIN')
            order=_paid_order(db,order_id)
            items=[dict(row) for row in db.execute(f"""SELECT {_REFUND_FIELDS} FROM web_order_refunds
                WHERE order_id=? ORDER BY recorded_at DESC,id""",(order_id,))]
        response.headers['Cache-Control']='no-store'
        return {**_refund_summary(order),'refunds':items}

    @app.post('/api/admin/orders/{order_id}/refunds')
    def record_refund(order_id:str,body:dict,request:Request):
        admin=require_admin(store,request)
        amount=_cents(body.get('amount_cents'),'退款金额',1)
        expected=_cents(body.get('expected_refunded_cents'),'已退款金额',0)
        reference=text_field(body,'refund_reference',300)
        reference_key=verified_reference_key(reference)
        note=text_field(body,'note',2000)
        if not reference_key or len(note)<2:
            raise HTTPException(422,'请填写渠道退款凭证号与退款依据')
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            order=_paid_order(db,order_id)
            previous=db.execute(f'SELECT {_REFUND_FIELDS} FROM web_order_refunds WHERE refund_reference_key=?',
                                (reference_key,)).fetchone()
            if previous:
                if previous['order_id']==order_id and previous['amount_cents']==amount:
                    return {**_refund_summary(order),'refund':dict(previous)}
                raise HTTPException(409,'该退款凭证号已用于其他退款记录')
            if expected!=order['refunded_cents']:
                raise HTTPException(409,'订单退款记录已变化，请刷新后核对可退金额')
            remaining=order['price_cents']-order['refunded_cents']
            if amount>remaining:
                raise HTTPException(422,'退款金额不可超过剩余可退金额')
            refund_id,now=secrets.token_hex(16),timestamp()
            db.execute("""INSERT INTO web_order_refunds
                (id,order_id,amount_cents,refund_reference,refund_reference_key,recorded_at,actor_id,note)
                VALUES(?,?,?,?,?,?,?,?)""",(refund_id,order_id,amount,reference,reference_key,now,admin['id'],note))
            revoked_grant=False
            if amount==remaining:
                db.execute("UPDATE web_orders SET status='revoked',revoked_at=COALESCE(revoked_at,?) WHERE id=?",
                           (now,order_id))
                revoked_grant=bool(db.execute("""UPDATE web_grants SET revoked_at=?
                    WHERE order_id=? AND revoked_at IS NULL""",(now,order_id)).rowcount)
            audit(db,admin['id'],'order.refund_recorded',order_id,
                  {'refund_id':refund_id,'amount_cents':amount,'revoked_order_grant':revoked_grant})
            saved=db.execute(f'SELECT {_REFUND_FIELDS} FROM web_order_refunds WHERE id=?',(refund_id,)).fetchone()
            return {**_refund_summary(_paid_order(db,order_id)),'refund':dict(saved)}
