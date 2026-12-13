"""Audit or refresh existing automatic covers from verified original files."""

import argparse
from collections import Counter
import json
import os
from pathlib import Path

from .covers import BOOK_SOURCE_LIMIT, CoverError, _revision, epub_cover, pdf_cover_page, render_pdf_page
from .library import VersionFileError, version_file
from .storage import Store


def refresh_covers(store, roots, *, apply=False):
    candidates = store.rows("""SELECT v.*,c.revision AS cover_revision FROM versions v
        LEFT JOIN automatic_covers c ON c.version_id=v.id
        WHERE v.available=1 AND v.error='' AND (v.format='pdf' AND v.pages>0
              OR v.format='epub' AND c.revision IS NULL)
        AND NOT EXISTS (SELECT 1 FROM removed_books WHERE book_id=v.book_id)
        AND NOT EXISTS (SELECT 1 FROM manual_covers WHERE book_id=v.book_id)
        ORDER BY v.created,v.id""")
    counts = Counter()
    for row in candidates:
        version = dict(row)
        counts['examined'] += 1
        try:
            path = version_file(store, version, roots, prefer_derived=False,
                                max_size=BOOK_SOURCE_LIMIT, mark_unavailable=False)
            old = version['cover_revision']
            if version['format'] == 'pdf':
                page = pdf_cover_page(path)
                if page == 1 and old:
                    counts['kept_first_page'] += 1
                    continue
                jpeg = render_pdf_page(path, page) if page else None
            else:
                jpeg = epub_cover(path)
            version_file(store, version, roots, prefer_derived=False,
                         max_size=BOOK_SOURCE_LIMIT, mark_unavailable=False)
        except (CoverError, VersionFileError, OSError):
            counts['unreadable'] += 1
            continue
        revision = _revision(version['format'], None, jpeg) if jpeg else None
        if revision == old:
            counts['unchanged' if jpeg else 'no_embedded_cover'] += 1
            continue
        outcome = ('replaced' if old else 'added') if jpeg else 'blank_or_wrapper_removed'
        if apply:
            with store.db() as db:
                db.execute('BEGIN IMMEDIATE')
                current = db.execute("""SELECT c.revision FROM versions v
                    LEFT JOIN automatic_covers c ON c.version_id=v.id
                    WHERE v.id=? AND v.hash=? AND v.path=? AND v.available=1
                    AND NOT EXISTS (SELECT 1 FROM removed_books WHERE book_id=v.book_id)
                    AND NOT EXISTS (SELECT 1 FROM manual_covers WHERE book_id=v.book_id)""",
                                     (version['id'], version['hash'], version['path'])).fetchone()
                if current is None or current['revision'] != old:
                    counts['changed_during_refresh'] += 1
                    continue
                db.execute("""INSERT INTO automatic_covers(version_id,revision,jpeg) VALUES(?,?,?)
                    ON CONFLICT(version_id) DO UPDATE SET revision=excluded.revision,
                    jpeg=excluded.jpeg,retry_after=NULL""", (version['id'], revision, jpeg))
        counts[outcome] += 1
    return dict(counts)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true', help='save the refreshed automatic covers')
    args = parser.parse_args()
    store = Store(os.environ['DATA_DIR'])
    roots = [Path(path).resolve() for path in os.environ.get('LIBRARY_DIRS', '').split(os.pathsep) if path]
    print(json.dumps({'applied': args.apply, **refresh_covers(store, roots, apply=args.apply)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
