"""Conservative package build information; fnOS validates signing and trust."""
import json
import os
from pathlib import Path

VERSION='1.2.14'
AUTHOR='Dong Kuifeng'

def information():
    result={'name':'NAS 书库','app_id':'nas-reader','version':VERSION,'author':AUTHOR,'channel':'candidate','signature':'unverified'}
    path=Path(os.getenv('READER_PACKAGE_INFO','/run/nas-reader/package-info.json'))
    try:
        if not path.is_file() or path.stat().st_size>8192:return result
        data=json.loads(path.read_text(encoding='utf-8'))
        valid=isinstance(data,dict) and data.get('app_id')=='nas-reader' and data.get('version')==VERSION
        pair=(data.get('channel'),data.get('signature')) if isinstance(data,dict) else None
        if valid and pair in [('candidate','unsigned'),('release','developer-signed')]:
            result.update(channel=data['channel'],signature=data['signature'])
    except (OSError,ValueError,TypeError):pass
    return result
