import {useRef,useState,type KeyboardEvent} from 'react';
import {CalendarDays,Check,ChevronDown,ChevronLeft,ChevronRight} from 'lucide-react';
import {useSitePreferences} from '../sitePreferences';
import {useWebResource} from '../useWebResource';
import './experienceCalendar.css';

type Day={day:string;seconds:number;qualified:boolean;reading_xp:number;streak_xp:number};
type Month={month:string;today:string;days:Day[];previous_month:string|null;next_month:string|null};
const endpoint='/me/experience/calendar';
const asDate=(day:string)=>new Date(day+'T00:00:00Z');
const arrows:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7};

export default function ExperienceCalendar(){
 const {t}=useSitePreferences();
 const [opened,setOpened]=useState(false);
 return <details className="rr-xp-rules rr-xp-calendar" onToggle={event=>{if(event.currentTarget.open)setOpened(true);}}>
  <summary><span><CalendarDays size={18} aria-hidden="true"/>{t('阅读日历')}</span><ChevronDown size={18} aria-hidden="true"/></summary>
  {opened&&<CalendarMonth/>}
 </details>;
}

function CalendarMonth(){
 const {t,locale}=useSitePreferences();
 const [month,setMonth]=useState<string|null>(null),[selection,setSelection]=useState<string|null>(null);
 const buttons=useRef(new Map<string,HTMLButtonElement>());
 const {data,error,loading,refresh}=useWebResource<Month>(endpoint+(month?'?month='+encodeURIComponent(month):''));
 const update=(value:string|null)=>{setMonth(value);setSelection(null);};
 const titleDate=new Intl.DateTimeFormat(locale,{year:'numeric',month:'long',timeZone:'UTC'});
 const displayMonth=data?.month??month;
 const isCurrent=data&&data.month===data.today.slice(0,7);
 const previous=data?.previous_month,next=data?.next_month;
 const active=data?.days.filter(day=>day.day<=data.today)??[];
 const selected=active.find(item=>item.day===selection)??active.find(item=>item.day===data?.today)
  ??active.slice().reverse().find(item=>item.seconds>0)??active[0];
 const compactDate=new Intl.DateTimeFormat(locale,{weekday:'short',timeZone:'UTC'});
 const fullDate=new Intl.DateTimeFormat(locale,{dateStyle:'full',timeZone:'UTC'});
 const navigateDay=(event:KeyboardEvent<HTMLButtonElement>,index:number)=>{
  const delta=arrows[event.key];
  if(delta===undefined&&event.key!=='Home'&&event.key!=='End')return;
  event.preventDefault();
  const target=active[event.key==='Home'?0:event.key==='End'?active.length-1:Math.max(0,Math.min(index+delta,active.length-1))];
  if(target){setSelection(target.day);buttons.current.get(target.day)?.focus();}
 };
 const duration=(seconds:number)=>{
  const minutes=Math.floor(seconds/60),rest=seconds%60;
  if(!rest)return t('{count} 分钟',{count:minutes.toLocaleString(locale)});
  if(!minutes)return t('{count} 秒',{count:rest});
  return t('{minutes} 分 {seconds} 秒',{minutes,seconds:rest});
 };
 const buckets=active.reduce((count,day)=>({days:count.days+Number(day.qualified),xp:count.xp+day.reading_xp+day.streak_xp}),{days:0,xp:0});
 const offset=data?(asDate(data.days[0].day).getUTCDay()+6)%7:0;
 return <div className="rr-xp-calendar-body">
  <div className="rr-xp-cal-toolbar">
   <div className="rr-xp-cal-nav">
    <button className="rr-icon-button" type="button" aria-label={t('上个月')} aria-disabled={!previous} onClick={()=>{if(previous)update(previous);}}><ChevronLeft size={18} aria-hidden="true"/></button>
    <h3 aria-live="polite">{displayMonth?titleDate.format(asDate(displayMonth+'-01')):t('本月')}</h3>
    <button className="rr-icon-button" type="button" aria-label={t('下个月')} aria-disabled={!next} onClick={()=>{if(next)update(next);}}><ChevronRight size={18} aria-hidden="true"/></button>
   </div>
   {month&&!isCurrent&&<button className="rr-button" type="button" onClick={()=>update(null)}>{t('回到本月')}</button>}
  </div>
  {loading&&!data&&<p className="rr-xp-note" role="status">{t('正在加载…')}</p>}
  {error&&<div className="rr-xp-empty"><p role="alert">{t('暂时无法读取这个月的记录。')}</p><button className="rr-button" type="button" disabled={loading} onClick={()=>void refresh()}>{t('重试')}</button></div>}
  {data&&selected&&<div className="rr-xp-cal-layout">
   <div>
    <div className="rr-xp-cal-grid" role="group" aria-label={t('选择日期查看阅读经验')}>
     {Array.from({length:7},(_,i)=><span className="rr-xp-cal-weekday" key={i} aria-hidden="true">{compactDate.format(asDate('2026-06-0'+(i+1)))}</span>)}
     {Array.from({length:offset},(_,i)=><span key={'gap-'+i} aria-hidden="true"/>)}
     {data.days.map((item,index)=>{
      const number=Number(item.day.slice(-2));
      if(item.day>data.today)return <span className="rr-xp-cal-future" key={item.day} aria-hidden="true">{number}</span>;
      const status=item.qualified?t('已达成'):item.seconds?t('未达成'):t('无计分阅读');
      return <button className="rr-xp-cal-day" key={item.day} type="button" data-reading={item.seconds>0} data-qualified={item.qualified}
       ref={node=>{if(node)buttons.current.set(item.day,node);else buttons.current.delete(item.day);}}
       tabIndex={item===selected?0:-1} aria-pressed={item===selected} aria-current={item.day===data.today?'date':undefined}
       aria-label={fullDate.format(asDate(item.day))+' · '+status} onKeyDown={event=>navigateDay(event,index)} onClick={()=>setSelection(item.day)}>
       {number}{item.qualified?<Check className="rr-xp-cal-mark" size={13} aria-hidden="true"/>:<span className="rr-xp-cal-mark rr-xp-cal-dot" aria-hidden="true"/>}
      </button>;
     })}
    </div>
    <p className="rr-xp-cal-legend"><span><Check size={14} aria-hidden="true"/>{t('已达成')}</span><span><i aria-hidden="true"/>{t('有阅读，未达标')}</span></p>
   </div>
   <div className="rr-xp-cal-detail">
    <p className="rr-xp-cal-month-tally">{t('当月达标 {days} 天 · 获得 {xp} XP',{days:buckets.days,xp:buckets.xp})}</p>
    <div aria-live="polite">
     <h4><time dateTime={selected.day}>{fullDate.format(asDate(selected.day))}</time></h4>
     {!selected.seconds&&<p className="rr-xp-note">{t('当天无计分阅读。')}</p>}
     <dl>
      <div><dt>{t('计分阅读')}</dt><dd>{duration(selected.seconds)}</dd></div>
      <div><dt>{t('每日阅读经验')}</dt><dd>{selected.reading_xp} XP</dd></div>
      <div><dt>{t('连续里程碑经验')}</dt><dd>{selected.streak_xp} XP</dd></div>
     </dl>
    </div>
    <p className="rr-xp-note">{t('按北京时间统计。')}</p>
   </div>
  </div>}
 </div>;
}
