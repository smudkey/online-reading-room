import json, sqlite3, uuid
from pathlib import Path
from contextlib import contextmanager
from datetime import datetime, timezone

def now():return datetime.now(timezone.utc).isoformat()
def uid():return uuid.uuid4().hex
def unpack(row):
    if row is None:return None
    result=dict(row)
    for k in ['tags','anchor','book_ids','value','position']:
        if k in result:
            try:result[k]=json.loads(result[k])
            except (TypeError,ValueError):pass
    for k in ['favorite','important','available']:
        if k in result:result[k]=bool(result[k])
    return result

class Store:
    def __init__(self,path):
        self.root=Path(path).resolve();self.root.mkdir(parents=True,exist_ok=True)
        for p in ['uploads','derived']: (self.root/p).mkdir(exist_ok=True)
        self.path=self.root/'reader.sqlite3'
        with self.db() as db:
            db.executescript('''
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,password TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,expires REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS books(id TEXT PRIMARY KEY,title TEXT NOT NULL,author TEXT DEFAULT '',publisher TEXT DEFAULT '',year INTEGER,print_pages INTEGER,tags TEXT DEFAULT '[]',favorite INTEGER DEFAULT 0,status TEXT DEFAULT 'to_read',created TEXT,updated TEXT);
            CREATE TABLE IF NOT EXISTS removed_books(book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,removed_at TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,book_id TEXT REFERENCES books(id),hash TEXT UNIQUE,path TEXT,format TEXT,pages INTEGER DEFAULT 0,text_pages INTEGER DEFAULT 0,available INTEGER DEFAULT 1,error TEXT DEFAULT '',derived TEXT DEFAULT '',created TEXT);
            CREATE INDEX IF NOT EXISTS versions_book_cover ON versions(book_id,format,created);
            CREATE TABLE IF NOT EXISTS automatic_covers(
                version_id TEXT PRIMARY KEY REFERENCES versions(id) ON DELETE CASCADE,
                revision TEXT,
                jpeg BLOB CHECK(length(jpeg)<=92160),
                retry_after INTEGER
            );
            CREATE TABLE IF NOT EXISTS manual_covers(
                book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
                revision TEXT NOT NULL,
                source TEXT NOT NULL CHECK(source IN ('upload','page')),
                page INTEGER,
                version_id TEXT REFERENCES versions(id) ON DELETE SET NULL,
                jpeg BLOB NOT NULL CHECK(length(jpeg)<=92160)
            );
            CREATE TABLE IF NOT EXISTS pages(version_id TEXT,n INTEGER,title TEXT,text TEXT,PRIMARY KEY(version_id,n));
            CREATE TABLE IF NOT EXISTS layouts(version_id TEXT PRIMARY KEY,source_hash TEXT NOT NULL,value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,book_id TEXT,version_id TEXT,kind TEXT,quote TEXT DEFAULT '',note TEXT DEFAULT '',page INTEGER DEFAULT 1,anchor TEXT DEFAULT '{}',color TEXT DEFAULT 'yellow',important INTEGER DEFAULT 0,revision INTEGER DEFAULT 1,created TEXT,updated TEXT);
            CREATE TABLE IF NOT EXISTS progress(version_id TEXT PRIMARY KEY,position TEXT,updated TEXT);
            CREATE TABLE IF NOT EXISTS shelves(id TEXT PRIMARY KEY,name TEXT,book_ids TEXT);
            CREATE TABLE IF NOT EXISTS wishlist(
                id TEXT PRIMARY KEY,title TEXT NOT NULL,author TEXT NOT NULL DEFAULT '',
                isbn TEXT NOT NULL DEFAULT '',note TEXT NOT NULL DEFAULT '',created TEXT NOT NULL,
                fulfilled_at TEXT,book_id TEXT REFERENCES books(id) ON DELETE SET NULL
            );
            CREATE INDEX IF NOT EXISTS wishlist_pending ON wishlist(id) WHERE fulfilled_at IS NULL;
            CREATE TABLE IF NOT EXISTS preferences(key TEXT PRIMARY KEY,value TEXT);
            CREATE TABLE IF NOT EXISTS directories(id TEXT PRIMARY KEY,path TEXT UNIQUE,name TEXT,recursive INTEGER DEFAULT 1,created TEXT);
            CREATE TABLE IF NOT EXISTS intervals(id TEXT PRIMARY KEY,book_id TEXT,version_id TEXT,start TEXT,end TEXT,sequence INTEGER);
            CREATE INDEX IF NOT EXISTS intervals_time ON intervals(start,end);
            CREATE TABLE IF NOT EXISTS exposures(version_id TEXT,anchor TEXT,book_id TEXT,words INTEGER,first_at TEXT,PRIMARY KEY(version_id,anchor));
            CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,type TEXT,version_id TEXT,start_page INTEGER,end_page INTEGER,status TEXT DEFAULT 'queued',progress INTEGER DEFAULT 0,total INTEGER DEFAULT 0,detail TEXT DEFAULT '',cancel INTEGER DEFAULT 0,created TEXT,updated TEXT);
            CREATE INDEX IF NOT EXISTS jobs_version_type ON jobs(version_id,type,created DESC);
            ''')
            # Web and worker may start together; serialize the additive migration.
            db.execute('BEGIN IMMEDIATE')
            if 'parent_id' not in {row['name'] for row in db.execute('PRAGMA table_info(jobs)')}:
                db.execute('ALTER TABLE jobs ADD COLUMN parent_id TEXT')
            book_columns={row['name'] for row in db.execute('PRAGMA table_info(books)')}
            for name in ('isbn','series','description'):
                if name not in book_columns:
                    db.execute(f"ALTER TABLE books ADD COLUMN {name} TEXT NOT NULL DEFAULT ''")
            db.execute('CREATE INDEX IF NOT EXISTS jobs_parent_created ON jobs(parent_id,created DESC)')
    @contextmanager
    def db(self):
        db=sqlite3.connect(self.path,timeout=30);db.row_factory=sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON');db.execute('PRAGMA busy_timeout=30000')
        try:yield db;db.commit()
        except:db.rollback();raise
        finally:db.close()
    def rows(self,sql,args=()):
        with self.db() as d:return [unpack(r) for r in d.execute(sql,args).fetchall()]
    def one(self,sql,args=()):
        with self.db() as d:return unpack(d.execute(sql,args).fetchone())
    def run(self,sql,args=()):
        with self.db() as d:d.execute(sql,args)
