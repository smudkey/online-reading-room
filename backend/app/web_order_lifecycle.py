"""Persistence rules for the offline payment and membership ledger."""
import unicodedata


OPEN_STATUSES = ('pending', 'submitted', 'needs_action')


def initialize_order_ledger(db):
    """Run inside the schema transaction; older orders and grants stay intact."""
    columns = {row['name'] for row in db.execute('PRAGMA table_info(web_orders)')}
    for name, declaration in (
        ('review_message', "TEXT NOT NULL DEFAULT ''"),
        ('reviewed_at', 'TEXT'),
        ('payment_reference', "TEXT NOT NULL DEFAULT ''"),
        ('payment_reference_key', 'TEXT'),
    ):
        if name not in columns:
            db.execute(f'ALTER TABLE web_orders ADD COLUMN {name} {declaration}')
    db.execute('CREATE UNIQUE INDEX IF NOT EXISTS web_orders_payment_reference ON web_orders(payment_reference_key)')
    db.execute('CREATE INDEX IF NOT EXISTS web_orders_user_state ON web_orders(user_id,status,created_at)')
    db.execute('CREATE INDEX IF NOT EXISTS web_grants_user_state ON web_grants(user_id,revoked_at,created_at)')
    db.execute("""CREATE TABLE IF NOT EXISTS web_order_refunds(
        id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES web_orders(id),
        amount_cents INTEGER NOT NULL CHECK(amount_cents>0),
        refund_reference TEXT NOT NULL, refund_reference_key TEXT NOT NULL UNIQUE,
        recorded_at TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES web_users(id), note TEXT NOT NULL)""")
    db.execute('CREATE INDEX IF NOT EXISTS web_refunds_order_time ON web_order_refunds(order_id,recorded_at)')
    db.execute('CREATE INDEX IF NOT EXISTS web_refunds_time ON web_order_refunds(recorded_at,id)')
    db.execute('CREATE INDEX IF NOT EXISTS web_orders_confirmation ON web_orders(confirmed_at,id)')


def payment_instructions(db):
    row = db.execute("SELECT value FROM web_settings WHERE key='payment_instructions'").fetchone()
    return (row['value'] or '').strip() if row else ''


def verified_reference_key(value):
    # Case/width or accidental spaces must not let one record count twice.
    return ''.join(unicodedata.normalize('NFKC', value).casefold().split())
