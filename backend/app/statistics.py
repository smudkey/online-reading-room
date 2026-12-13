from datetime import datetime,timedelta,date,timezone
from zoneinfo import ZoneInfo
from collections import defaultdict
import heapq

def dt(value):
    d=datetime.fromisoformat(value.replace('Z','+00:00'))
    return d.replace(tzinfo=timezone.utc) if d.tzinfo is None else d

def summarize(intervals,exposures,start,end,tz='Asia/Shanghai'):
    zone=ZoneInfo(tz);lo=datetime.combine(date.fromisoformat(start),datetime.min.time(),zone).timestamp()
    hi=datetime.combine(date.fromisoformat(end)+timedelta(days=1),datetime.min.time(),zone).timestamp()
    daily={};day=date.fromisoformat(start)
    while day<=date.fromisoformat(end):daily[day.isoformat()]=0.;day+=timedelta(days=1)
    hours=[0.]*24;per={};events=[]
    def book(k):return per.setdefault(k,{'seconds':0.,'days':set(),'words':0})
    for i,r in enumerate(intervals):
        a=max(lo,dt(r['start']).timestamp());b=min(hi,dt(r['end']).timestamp())
        if b>a:events.extend([(a,1,i,r),(b,0,i,r)])
    events.sort(key=lambda e:(e[0],e[1]));active=set();heap=[];last=None
    for stamp,kind,i,r in events:
        while heap and heap[0][1] not in active:heapq.heappop(heap)
        if last is not None and stamp>last and heap:
            owner=heap[0][2]['book_id'];cursor=last
            while cursor<stamp:
                local=datetime.fromtimestamp(cursor,zone)
                boundary=(local.replace(minute=0,second=0,microsecond=0)+timedelta(hours=1)).timestamp()
                stop=min(stamp,max(cursor+1,boundary));seconds=stop-cursor;key=local.date().isoformat()
                daily[key]=daily.get(key,0)+seconds;hours[local.hour]+=seconds
                b=book(owner);b['seconds']+=seconds;b['days'].add(key);cursor=stop
        if kind:active.add(i);heapq.heappush(heap,(-r.get('sequence',i),i,r))
        else:active.discard(i)
        last=stamp
    for e in exposures:
        if lo<=dt(e['first_at']).timestamp()<hi:book(e['book_id'])['words']+=e['words']
    for b in per.values():b['days']=len(b['days'])
    return {'seconds':sum(hours),'days':sum(v>0 for v in daily.values()),'books':sum(b['seconds']>0 for b in per.values()),'words':sum(b['words'] for b in per.values()),'daily':daily,'hours':hours,'per_book':per,'start':start,'end':end,'timezone':tz}
