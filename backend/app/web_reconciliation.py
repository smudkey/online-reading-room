"""Date-bounded reconciliation of confirmed receipts and recorded refunds."""
import csv
import io
from datetime import date, datetime, time, timedelta, timezone

from fastapi import HTTPException, Query, Request, Response

from .web_accounts import require_admin
from .web_vip_entitlements import SHANGHAI, as_datetime


_MAX_DAYS=92
_MAX_CSV_ROWS=10000
_EVENTS="""WITH events AS (
    SELECT 'receipt' AS kind,o.id AS event_id,o.id AS order_id,o.user_id,o.plan_name,
           o.confirmed_at AS recorded_at,o.price_cents AS cents,o.payment_reference AS reference
    FROM web_orders o WHERE o.confirmed_at>=:start AND o.confirmed_at<:stop
    UNION ALL
    SELECT 'refund',r.id,o.id,o.user_id,o.plan_name,r.recorded_at,-r.amount_cents,r.refund_reference
    FROM web_order_refunds r JOIN web_orders o ON o.id=r.order_id
    WHERE r.recorded_at>=:start AND r.recorded_at<:stop
    ) """


def _period(start_text, end_text):
    try:
        start,end=date.fromisoformat(start_text),date.fromisoformat(end_text)
        if start.isoformat()!=start_text or end.isoformat()!=end_text or not 0<=(end-start).days<_MAX_DAYS:
            raise ValueError()
        start_at=datetime.combine(start,time.min,SHANGHAI).astimezone(timezone.utc)
        stop_at=datetime.combine(end+timedelta(days=1),time.min,SHANGHAI).astimezone(timezone.utc)
    except (ValueError, OverflowError):
        raise HTTPException(422,'请选择有效的北京时间日期，单次最多查询 92 天') from None
    return {'start':start_at.isoformat(),'stop':stop_at.isoformat()}


def _event_rows(db, bounds, limit, offset):
    rows=db.execute(_EVENTS+"""SELECT e.kind,e.event_id,e.order_id,u.username,e.plan_name,e.recorded_at,e.cents,e.reference
        FROM events e JOIN web_users u ON u.id=e.user_id ORDER BY e.recorded_at DESC,e.event_id,e.kind
        LIMIT :limit OFFSET :offset""",{**bounds,'limit':limit,'offset':offset})
    return [{**dict(row),'recorded_at':as_datetime(row['recorded_at']).astimezone(SHANGHAI).isoformat()} for row in rows]


def _totals(db,bounds):
    row=db.execute(_EVENTS+"""SELECT
        COALESCE(sum(CASE WHEN kind='receipt' THEN cents ELSE 0 END),0) received_cents,
        COALESCE(sum(CASE WHEN kind='refund' THEN -cents ELSE 0 END),0) refunded_cents,
        COALESCE(sum(cents),0) net_cents,
        count(CASE WHEN kind='receipt' THEN 1 END) received_count,
        count(CASE WHEN kind='refund' THEN 1 END) refund_count
        FROM events""",bounds).fetchone()
    return dict(row)


def _safe_cell(value):
    text=str(value or '')
    # Avoid spreadsheet interpretation of user-entered names and references.
    prefix=text.lstrip(' \t\r\n\ufeff')
    return "'"+text if text.startswith(('\t','\r','\n')) or prefix.startswith(('=','+','-','@','＝','＋','－','＠')) else text


def _money(cents):
    whole,sub=divmod(abs(cents),100)
    return ('-' if cents<0 else '')+f'{whole}.{sub:02d}'


def install_reconciliation_routes(app, store):
    @app.get('/api/admin/reconciliation')
    def reconciliation(request:Request,response:Response,
                       start:str=Query(alias='from'),end:str=Query(alias='to'),
                       offset:int=Query(0,ge=0),limit:int=Query(30,ge=1,le=100)):
        require_admin(store,request)
        bounds=_period(start,end)
        with store.db() as db:
            db.execute('BEGIN')
            totals=_totals(db,bounds)
            rows=_event_rows(db,bounds,limit,offset)
        response.headers['Cache-Control']='no-store'
        return {'from':start,'to':end,'totals':totals,'rows':rows,
                'total':totals['received_count']+totals['refund_count']}

    @app.get('/api/admin/reconciliation.csv')
    def export_reconciliation(request:Request,start:str=Query(alias='from'),end:str=Query(alias='to')):
        require_admin(store,request)
        bounds=_period(start,end)
        with store.db() as db:
            rows=_event_rows(db,bounds,_MAX_CSV_ROWS+1,0)
        if len(rows)>_MAX_CSV_ROWS:
            raise HTTPException(422,'导出最多 10,000 笔流水，请缩小日期范围')
        stream=io.StringIO(newline='')
        writer=csv.writer(stream)
        writer.writerow(['登记时间（北京时间）','类型','订单号','读者','套餐','金额（人民币元）','渠道凭证号'])
        for row in rows:
            writer.writerow([row['recorded_at'],'收款' if row['kind']=='receipt' else '退款',
                             _safe_cell(row['order_id']),_safe_cell(row['username']),_safe_cell(row['plan_name']),
                             _money(row['cents']),_safe_cell(row['reference'])])
        return Response(stream.getvalue().encode('utf-8-sig'),media_type='text/csv',
                        headers={'Cache-Control':'no-store','Content-Disposition':f'attachment; filename="vip-reconciliation-{start}_{end}.csv"'})
