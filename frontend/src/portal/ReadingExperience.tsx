import {useRef,useState} from 'react';
import {ArrowRight,BookOpenCheck,Check,ChevronDown,Circle,Clock3,History} from 'lucide-react';
import {api} from '../api';
import {useSitePreferences} from '../sitePreferences';
import {useWebResource} from '../useWebResource';
import PageIntro from './PageIntro';
import ExperienceCalendar from './ExperienceCalendar';
import './readingExperience.css';

type Level={number:number;label:string;threshold:number};
type Day={day:string;seconds:number;qualified:boolean};
type Entry={id:number;kind:'reading'|'streak';day:string;goal:number;xp:number};
type RoadmapLevel=Level&{earned_on?:string|null;earned_from?:Pick<Entry,'kind'|'goal'>|null};
type HistoryFilter='all'|Entry['kind'];
type HistoryPage={history:Entry[];next_before:number|null};
type AchievementTrack={kind:'days'|'minutes';value:number;milestones:{goal:number;earned_on:string|null}[]};
type Experience=HistoryPage&{
 timezone:string;total_xp:number;level:Level;next_level:Level|null;levels:RoadmapLevel[];
 today:Day&{xp:number;cap:number};daily_steps:{minutes:number;xp:number}[];
 streak:{current:number;longest:number};milestones:{days:number;xp:number;earned_on:string|null}[];
 week:Day[];achievements:AchievementTrack[];
};
const endpoint='/me/experience';
const bookHref='#/catalogue';
const formatDate=(day:string,locale:string,timezone:string,options:Intl.DateTimeFormatOptions)=>
 new Intl.DateTimeFormat(locale,{...options,timeZone:timezone}).format(new Date(day+'T00:00:00+08:00'));
const awardLabel=(kind:Entry['kind'])=>kind==='streak'?'连续阅读 {count} 天':'当日读满 {count} 分钟';
const historyHref=(kind:HistoryFilter,before?:number)=>{
 const params=new URLSearchParams();
 if(kind!=='all')params.set('kind',kind);
 if(before!==undefined)params.set('before',String(before));
 return endpoint+'/history'+(params.size?'?'+params:'');
};

export default function ReadingExperience(){
 const {t}=useSitePreferences();
 const {data,error,loading,refresh}=useWebResource<Experience>(endpoint);
 return <div className="rr-wrap rr-experience">
  <PageIntro title={t('阅读成长')} description={t('每次认真阅读，都离下一级更近。经验等级与 VIP 阅读权限独立。')}
   actions={<a className="rr-button" href="#/statistics">{t('阅读统计')}<ArrowRight size={16} aria-hidden="true"/></a>}/>
  {error&&<div className="rr-xp-error" role="alert">
   <p>{t('暂时无法读取成长记录。')}</p><button type="button" className="rr-button" disabled={loading} onClick={()=>void refresh()}>{t('重试')}</button>
  </div>}
  {!data&&loading&&<div className="rr-xp-skeleton" role="status"><span className="sr-only">{t('正在加载成长记录…')}</span></div>}
  {data&&<div className="rr-xp-content">
   <Progress summary={data}/>
   <Rules summary={data}/>
   <Streak summary={data}/>
   <ExperienceCalendar/>
   {!!data.achievements?.length&&<Achievements summary={data}/>}
   <Ledger key={data.history[0]?.id??0} summary={data}/>
   <p className="rr-xp-footnote">{t('经验记录仅本人可见。按北京时间统计，功能上线前的阅读记录不补发经验。')}</p>
  </div>}
 </div>;
}

function Progress({summary:s}:{summary:Experience}){
 const {t,locale}=useSitePreferences();
 const xp=(value:number)=>value.toLocaleString(locale)+' XP';
 const current=s.level,next=s.next_level;
 const nextStep=s.daily_steps.find(step=>step.minutes*60>s.today.seconds);
 const dailyMinutes=Math.floor(s.today.seconds/60);
 return <section className="rr-xp-panel rr-xp-overview" aria-label={t('等级和今日经验')}>
  <div className="rr-xp-rank">
   <h2>{t('当前等级')}</h2>
   <div className="rr-xp-identity">
    <span className="rr-xp-icon"><BookOpenCheck size={26} aria-hidden="true"/></span>
    <div><p className="rr-xp-level">Lv. {current.number}</p><p className="rr-xp-rank-name">{t(current.label)}</p></div>
    <div className="rr-xp-total"><strong>{xp(s.total_xp)}</strong><span>{t('累计经验')}</span></div>
   </div>
   <progress className="rr-xp-meter" value={next?s.total_xp-current.threshold:1} max={next?next.threshold-current.threshold:1} aria-label={t('等级进度')}/>
   {next?<div className="rr-xp-rank-end">
    <span>{t('下一级：Lv. {level} · {name}',{level:next.number,name:t(next.label)})}</span><strong>{t('还差 {xp}',{xp:xp(next.threshold-s.total_xp)})}</strong>
   </div>:<p className="rr-xp-note">{t('已达到最高等级，之后的阅读仍会累计经验。')}</p>}
  </div>
  <div className="rr-xp-daily">
   <h2><Clock3 size={18} aria-hidden="true"/>{t('今日经验')}</h2>
   <div className="rr-xp-day-tally"><strong>+{xp(s.today.xp)}</strong><span>{t('每日上限 {xp}',{xp:xp(s.today.cap)})}</span></div>
   <p className="rr-xp-note">{t('今日计分阅读 {minutes} 分钟',{minutes:dailyMinutes})}</p>
   <ol className="rr-xp-steps">
    {s.daily_steps.map(step=>{
     const reached=s.today.seconds>=step.minutes*60;
     return <li key={step.minutes} data-earned={reached}>
      <span>{t('{count} 分钟',{count:step.minutes})}</span><b>+{step.xp} XP</b>
      {reached&&<span className="sr-only">{t('已达成')}</span>}
     </li>;
    })}
   </ol>
   <p className="rr-xp-note">{nextStep?t('再读 {minutes} 分钟可获得下一档经验。',{minutes:Math.ceil((nextStep.minutes*60-s.today.seconds)/60)})
    :t('今日常规经验已拿满，阅读统计仍继续记录。')}</p>
  </div>
 </section>;
}

function Streak({summary:s}:{summary:Experience}){
 const {t,locale}=useSitePreferences();
 return <section className="rr-xp-section" aria-labelledby="rr-xp-streak">
  <header className="rr-xp-section-head">
   <div><h2 id="rr-xp-streak">{t('连续阅读')}</h2><p>{t('每天读满 {minutes} 分钟即记为达标。',{minutes:s.daily_steps[0].minutes})}</p></div>
   <div className="rr-xp-streak-number"><strong>{s.streak.current===1?t('1 天'):t('{count} 天',{count:s.streak.current})}</strong><span>{s.streak.longest===1?t('最长 1 天'):t('最长 {count} 天',{count:s.streak.longest})}</span></div>
  </header>
  <ol className="rr-xp-week" aria-label={t('最近 7 天达标情况')}>
   {s.week.map(day=>{
    const today=day.day===s.today.day;
    const label=formatDate(day.day,locale,s.timezone,{month:'short',day:'numeric'});
    return <li key={day.day} data-earned={day.qualified} data-today={today}>
     <span>{today?t('今天'):formatDate(day.day,locale,s.timezone,{weekday:'short'})}</span>
     <time dateTime={day.day} aria-label={label}>{day.day.slice(-2)}</time>
     {day.qualified?<><Check size={16} aria-hidden="true"/><span className="sr-only">{t('已达成')}</span></>:<><span className="rr-xp-day-dot" aria-hidden="true"/><span className="sr-only">{t('未达成')}</span></>}
    </li>;
   })}
  </ol>
  <ul className="rr-xp-achievements" aria-label={t('连续阅读里程碑')}>
   {s.milestones.map(milestone=><li key={milestone.days} data-earned={!!milestone.earned_on}>
    {milestone.earned_on&&<Check size={15} aria-hidden="true"/>}
    <span>{t('连续 {count} 天',{count:milestone.days})}</span><strong>+{milestone.xp} XP</strong>
    <small>{milestone.earned_on?formatDate(milestone.earned_on,locale,s.timezone,{month:'short',day:'numeric'}):t('未达成')}</small>
   </li>)}
  </ul>
 </section>;
}

function Achievements({summary:s}:{summary:Experience}){
 const {t,locale}=useSitePreferences();
 const number=(value:number)=>value.toLocaleString(locale);
 const duration=(minutes:number)=>{
  const hours=Math.floor(minutes/60),rest=minutes%60;
  if(!hours)return t('{count} 分钟',{count:number(rest)});
  return rest?t('{hours} 小时 {minutes} 分钟',{hours:number(hours),minutes:number(rest)}):t('{count} 小时',{count:number(hours)});
 };
 return <section className="rr-xp-section" aria-labelledby="rr-xp-achievement-title">
  <header className="rr-xp-section-head"><div><h2 id="rr-xp-achievement-title">{t('累计阅读成就')}</h2>
   <p>{t('间隔几天也能继续积累。成就只记录进步，不额外发放经验。')}</p></div></header>
  <div className="rr-xp-tracks">
   {s.achievements.map(track=>{
    const isDays=track.kind==='days',title=t(isDays?'累计达标天数':'累计计分时长');
    const format=(value:number)=>isDays?(value===1?t('1 天'):t('{count} 天',{count:number(value)})):duration(value);
    const next=track.milestones.find(milestone=>!milestone.earned_on);
    const max=next?.goal??track.milestones.at(-1)?.goal??1;
    return <article className="rr-xp-track" key={track.kind} aria-labelledby={'rr-xp-track-'+track.kind}>
     <h3 id={'rr-xp-track-'+track.kind}>{title}</h3>
     <div className="rr-xp-track-tally"><strong>{format(track.value)}</strong>
      <span>{next?t('下一项还差 {amount}',{amount:format(next.goal-track.value)}):t('全部达成')}</span>
     </div>
     <progress className="rr-xp-meter" value={Math.min(max,track.value)} max={max} aria-label={title}/>
     <ul className="rr-xp-track-milestones" aria-label={title}>
      {track.milestones.map(milestone=><li key={milestone.goal} data-earned={!!milestone.earned_on} aria-current={milestone===next?'step':undefined}>
       {milestone.earned_on?<Check size={16} aria-hidden="true"/>:<Circle size={12} aria-hidden="true"/>}
       <strong>{format(milestone.goal)}</strong>
       {milestone.earned_on?<span><span className="sr-only">{t('达成于')}</span><time dateTime={milestone.earned_on}>{formatDate(milestone.earned_on,locale,s.timezone,{dateStyle:'medium'})}</time></span>:
        <span>{milestone===next?t('下一项成就'):t('未达成')}</span>}
      </li>)}
     </ul>
    </article>;
   })}
  </div>
  <p className="rr-xp-note">{t('达标天数按每天读满 {minimum} 分钟计算；累计计分时长每天计入最多 {maximum} 分钟。',{
   minimum:s.daily_steps[0].minutes,maximum:s.daily_steps.at(-1)?.minutes??0})}</p>
 </section>;
}

function Ledger({summary:s}:{summary:Experience}){
 const {t}=useSitePreferences();
 const [kind,setKind]=useState<HistoryFilter>('all');
 return <section className="rr-xp-section" aria-labelledby="rr-xp-ledger">
  <header className="rr-xp-section-head rr-xp-ledger-head">
   <div><h2 id="rr-xp-ledger"><History size={19} aria-hidden="true"/>{t('经验明细')}</h2>
    <p>{t('每次达成阅读目标或连续里程碑，都会在这里记一笔。')}</p></div>
   <label className="rr-xp-history-filter"><span>{t('经验来源')}</span>
    <select value={kind} onChange={event=>setKind(event.target.value as HistoryFilter)}>
     <option value="all">{t('全部来源')}</option>
     <option value="reading">{t('每日阅读')}</option>
     <option value="streak">{t('连续里程碑')}</option>
    </select>
   </label>
  </header>
  {kind==='all'?<LedgerList first={s} kind={kind} summary={s}/>:<FilteredLedger key={kind} kind={kind} summary={s}/>}
 </section>;
}

function FilteredLedger({summary,kind}:{summary:Experience;kind:Entry['kind']}){
 const {t}=useSitePreferences();
 const {data,error,loading,refresh}=useWebResource<HistoryPage>(historyHref(kind));
 if(error)return <div className="rr-xp-empty"><p role="alert">{t('暂时无法读取这个分类的经验。')}</p><button className="rr-button" type="button" disabled={loading} onClick={()=>void refresh()}>{t('重试')}</button></div>;
 if(!data)return <p className="rr-xp-note" role="status">{t('正在加载…')}</p>;
 return <LedgerList first={data} kind={kind} summary={summary}/>;
}

function LedgerList({first,summary:s,kind}:{first:HistoryPage;summary:Experience;kind:HistoryFilter}){
 const {t,locale}=useSitePreferences();
 const [entries,setEntries]=useState(first.history),[cursor,setCursor]=useState(first.next_before),[error,setError]=useState(false),[loading,setLoading]=useState(false);
 const lock=useRef(false);
 const load=async()=>{
  if(cursor===null||lock.current)return;
  lock.current=true;setLoading(true);setError(false);
  try{
   const page=await api<HistoryPage>(historyHref(kind,cursor));
   setEntries(current=>[...current,...page.history]);setCursor(page.next_before);
  }catch{setError(true);}
  finally{lock.current=false;setLoading(false);}
 };
 return <>
  {entries.length===0?<div className="rr-xp-empty">
   {kind==='all'?<><p>{t('还没有经验记录。今天读满 {minutes} 分钟，就能获得第一笔经验。',{minutes:s.daily_steps[0].minutes})}</p>
    <a className="rr-button rr-primary" href={bookHref}>{t('去找一本书')}<ArrowRight size={16} aria-hidden="true"/></a></>:
    <p role="status">{t('这个分类还没有经验记录。')}</p>}
  </div>:
   <ol className="rr-xp-ledger">
    {entries.map(entry=><li key={entry.id}>
     <strong>{t(awardLabel(entry.kind),{count:entry.goal})}</strong>
     <time dateTime={entry.day}>{formatDate(entry.day,locale,s.timezone,{dateStyle:'medium'})}</time><b>+{entry.xp} XP</b>
    </li>)}
   </ol>}
  {error&&<p role="alert" className="rr-xp-note">{t('暂时无法读取更早的记录。')}</p>}
  {cursor!==null&&<button type="button" className="rr-button" disabled={loading} onClick={()=>void load()}>{loading?t('正在加载…'):t('加载更早记录')}</button>}
 </>;
}

function Rules({summary:s}:{summary:Experience}){
 const {t,locale}=useSitePreferences();
 const xp=(value:number)=>value.toLocaleString(locale)+' XP';
 return <details className="rr-xp-rules rr-xp-roadmap">
  <summary>{t('等级路线与计分规则')}<ChevronDown size={18} aria-hidden="true"/></summary>
  <div>
   <p>{t('按累计经验解锁。达成日期以触发升级的经验记录为准。')}</p>
   <ol aria-label={t('等级一览')}>
    {s.levels.map(level=>{
     const current=level.number===s.level.number,next=level.number===s.next_level?.number,earned=level.number<=s.level.number;
     const state=current?t('当前等级'):earned?t('已达成'):next?t('下一级'):t('尚未解锁');
     return <li key={level.number} aria-current={current?'true':undefined} data-earned={earned} data-next={next}>
      <span className="rr-xp-level-number">Lv. {level.number}</span>
      <strong>{t(level.label)}</strong><span className="rr-xp-level-threshold">{xp(level.threshold)}</span>
      <div className="rr-xp-level-detail">
       <span className="rr-xp-level-status">{earned&&<Check size={14} aria-hidden="true"/>}{state}</span>
       {level.earned_on?<time dateTime={level.earned_on}>{formatDate(level.earned_on,locale,s.timezone,{dateStyle:'medium'})}</time>:
        level.number===1?<span>{t('起始等级')}</span>:next?<span>{t('还差 {xp}',{xp:xp(level.threshold-s.total_xp)})}</span>:null}
       {level.earned_from&&<span>{t('升级来源：{source}',{source:t(awardLabel(level.earned_from.kind),{count:level.earned_from.goal})})}</span>}
      </div>
     </li>;
    })}
   </ol>
   <h3>{t('计分说明')}</h3>
   <p>{t('按有效的在线阅读时段计分，同时在多个设备阅读只计一次。收藏、评论、手动标记读完和购买会员不产生经验。')}</p>
   <p>{t('每日各档经验可叠加，连续阅读里程碑每档只奖励一次。')}</p>
  </div>
 </details>;
}
