import {useSitePreferences} from '../sitePreferences';
import type {MessageValues} from '../sitePreferencesModel';
import {lazy,Suspense,useRef,useState,type FormEvent,type KeyboardEvent} from 'react';
import {ArrowRight,CalendarDays,ChartNoAxesCombined,Check,ChevronLeft,ChevronRight,Target} from 'lucide-react';
import {api} from '../api';
import {Loading} from '../components';
import {useWebResource} from '../useWebResource';
import PageIntro from './PageIntro';
import './readingStats.css';

const Details=lazy(()=>import('../Statistics'));
const endpoint='/me/reading-goal';
type GoalSummary={today:string;timezone:string;daily_goal_minutes:number|null;daily:Record<string,number>};
type Calendar={month:string;today:string;daily:Record<string,number>};
type Counts={books:number;files:number;archives:number};
const presets=[10,20,30,45];
const dayLabels={en:new Intl.DateTimeFormat('en',{dateStyle:'long',timeZone:'UTC'}),'zh-CN':new Intl.DateTimeFormat('zh-CN',{dateStyle:'long',timeZone:'UTC'})};
const dateValue=(day:string)=>new Date(day+'T00:00:00Z');
const beijingDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
function todayInBeijing(){
 const parts=Object.fromEntries(beijingDate.formatToParts().map(part=>[part.type,part.value]));
 return [parts.year,parts.month,parts.day].join('-');
}
function shiftMonth(month:string,delta:number){
 const date=dateValue(month+'-01');
 date.setUTCMonth(date.getUTCMonth()+delta);
 return date.toISOString().slice(0,7);
}

function elapsed(seconds:number,t:(source:string,values?:MessageValues)=>string){
 const minutes=Math.floor(seconds/60);
 if(!minutes&&seconds>0)return t('不到 1 分钟');
 if(minutes<60)return t('{count} 分钟',{count:minutes});
 return t('{count} 小时',{count:Math.floor(minutes/60)})+(minutes%60?' '+t('{count} 分钟',{count:minutes%60}):'');
}

export default function WebReadingStats({counts}:{counts:Counts}){
 const {t}=useSitePreferences();
 const {data,error,loading,refresh}=useWebResource<GoalSummary>(endpoint);
 return <div className="rr-wrap rr-reading-stats">
  <PageIntro title={t("阅读统计")} description={t("看一看读了多久，给自己定一个容易坚持的目标。")} actions={<div className="row wrap"><a className="rr-button" href="#/experience">{t("阅读成长")}</a><a className="rr-button" href="#/shelves">{t("返回我的阅读")} <ArrowRight size={17} aria-hidden="true"/></a></div>}/>
  <div className="rr-goal-grid">
   {error?<div className="rr-goal-panel" role="alert"><p>{t(error.message)}</p><button className="rr-button" type="button" onClick={()=>void refresh()}>{t("重新加载阅读记录")}</button></div>:
    loading&&!data?<div className="rr-goal-skeleton" role="status"><span className="sr-only">{t("正在加载阅读记录…")}</span></div>:
    data&&<Today summary={data} onSaved={refresh}/>}
   <Activity summary={data}/>
  </div>
  <p className="rr-goal-note">{t("按北京时间统计有效的前台阅读时段；跨设备同时阅读的重叠时段只计一次。")}</p>
  <section className="rr-stat-detail" aria-labelledby="rr-stat-detail-label">
   <header className="rr-stat-heading">
    <ChartNoAxesCombined size={19} aria-hidden="true"/>
    <div><h2 id="rr-stat-detail-label">{t("详细统计")}</h2><p>{t("趋势、阅读时段、逐书明细和导出")}</p></div>
   </header>
   <Suspense fallback={<Loading/>}><Details counts={counts} embedded/></Suspense>
  </section>
 </div>;
}

function Today({summary,onSaved}:{summary:GoalSummary;onSaved:()=>Promise<void>}){
 const {t}=useSitePreferences();
 const [editing,setEditing]=useState(false),[status,setStatus]=useState('');
 const goal=summary.daily_goal_minutes,todaySeconds=summary.daily[summary.today]||0;
 const goalSeconds=goal?goal*60:0,remaining=Math.max(0,goalSeconds-todaySeconds);
 const done=!!goal&&!remaining;
 return <section className="rr-goal-panel rr-goal-today" aria-labelledby="rr-goal-today">
  <header className="rr-goal-head"><h2 id="rr-goal-today"><Target size={19} aria-hidden="true"/>{t("今日阅读")}</h2><time dateTime={summary.today}>{summary.today.slice(5).replace('-',t(" 月 "))} {t("日")}</time></header>
  <div className="rr-goal-value">{elapsed(todaySeconds,t)}</div>
  {goal&&<><progress max={goalSeconds} value={Math.min(todaySeconds,goalSeconds)} aria-label={t("今日阅读目标进度")} aria-valuetext={elapsed(todaySeconds,t)+t("，每日目标 ")+goal+t(" 分钟")}/>
   <p className="rr-goal-target-state">{done&&<Check size={17} aria-hidden="true"/>}{done?t("今日目标已达成"):t("距离目标还差 ")+Math.ceil(remaining/60)+t(" 分钟")}<span>{t("每日目标")} {goal} {t("分钟")}</span></p></>}
  {!goal&&<p className="rr-goal-support">{t("任选一个适合自己的时长，也可以只查看阅读记录。")}</p>}
  {!editing?<button type="button" className="rr-button" onClick={()=>{setStatus('');setEditing(true);}}>{goal?t("调整目标"):t("设置每日目标")}</button>:
   <GoalEditor goal={goal} onCancel={()=>setEditing(false)} onSaved={async value=>{await onSaved();setEditing(false);setStatus(value===null?t('已关闭每日阅读目标。'):t('每日目标已设为 {count} 分钟。',{count:value}));}}/>}
  <p className="rr-goal-feedback" role="status">{status}</p>
 </section>;
}

function GoalEditor({goal,onCancel,onSaved}:{goal:number|null;onCancel:()=>void;onSaved:(minutes:number|null)=>Promise<void>}){
 const {t}=useSitePreferences();
 const [minutes,setMinutes]=useState(String(goal??20)),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const lock=useRef(false);
 const save=async(value:number|null)=>{
  if(lock.current)return;
  if(value!==null&&(!Number.isInteger(value)||value<5||value>180)){setError('请输入 5 至 180 分钟的整数。');return;}
  lock.current=true;setBusy(true);setError('');
  try{
   const result=await api<Pick<GoalSummary,'daily_goal_minutes'>>(endpoint,'PATCH',{daily_goal_minutes:value});
   await onSaved(result.daily_goal_minutes);
  }catch(error){setError((error as Error).message);}
  finally{lock.current=false;setBusy(false);}
 };
 const submit=(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();void save(Number(minutes));};
 return <form className="rr-goal-editor" onSubmit={submit}>
  <div className="rr-goal-actions" role="group" aria-label={t("目标建议时长")}>
   {presets.map(value=><button type="button" className="rr-button" key={value} aria-pressed={Number(minutes)===value} disabled={busy} onClick={()=>setMinutes(String(value))}>{value} {t("分钟")}</button>)}
  </div>
  <label>{t("每日分钟数")}<input type="number" inputMode="numeric" name="minutes" value={minutes} min={5} max={180} step={1} required disabled={busy} onChange={event=>setMinutes(event.target.value)}/></label>
  {error&&<p className="error" role="alert">{t(error)}</p>}
  <div className="rr-goal-actions">
   <button type="submit" className="rr-button rr-primary" disabled={busy}>{busy?t("正在保存…"):t("保存目标")}</button>
   <button type="button" className="rr-button" disabled={busy} onClick={onCancel}>{t("取消")}</button>
   {goal&&<button type="button" className="rr-link" disabled={busy} onClick={()=>void save(null)}>{t("关闭目标")}</button>}
  </div>
 </form>;
}

function Activity({summary}:{summary?:GoalSummary}){
 const {t,locale}=useSitePreferences();
 const [month,setMonth]=useState<string|null>(null),[selection,setSelection]=useState('');
 const {data,error,loading,refresh}=useWebResource<Calendar>(endpoint+'/calendar'+(month?'?month='+encodeURIComponent(month):''));
 const buttons=useRef(new Map<string,HTMLButtonElement>());
 const today=data?.today??summary?.today??todayInBeijing(),currentMonth=today.slice(0,7);
 const displayMonth=month??data?.month??currentMonth,first=dateValue(displayMonth+'-01');
 const last=dateValue(displayMonth+'-01');last.setUTCMonth(last.getUTCMonth()+1,0);
 const monthLabel=new Intl.DateTimeFormat(locale,{year:'numeric',month:'long',timeZone:'UTC'}).format(first);
 const weekdays=new Intl.DateTimeFormat(locale,{weekday:'short',timeZone:'UTC'});
 const allDates=Array.from({length:last.getUTCDate()},(_,i)=>displayMonth+'-'+String(i+1).padStart(2,'0'));
 const dates=allDates.filter(date=>date<=today);
 const daily=data?.daily??summary?.daily;
 const activeDates=dates.filter(date=>(daily?.[date]??0)>0);
 const selected=dates.includes(selection)?selection:displayMonth===currentMonth?today:activeDates.at(-1)??dates[0];
 const selectedSeconds=daily?.[selected]??0;
 const dayText=(date:string)=>dayLabels[locale].format(dateValue(date));
 const change=(value:string|null)=>{setMonth(value);setSelection('');};
 const keys=(event:KeyboardEvent<HTMLButtonElement>,i:number)=>{
  const delta=({ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7} as Record<string,number>)[event.key];
  if(delta===undefined&&event.key!=='Home'&&event.key!=='End')return;
  event.preventDefault();
  const item=dates[event.key==='Home'?0:event.key==='End'?dates.length-1:Math.max(0,Math.min(i+delta,dates.length-1))];
  if(item){setSelection(item);buttons.current.get(item)?.focus();}
 };
 return <section className="rr-goal-panel rr-goal-history" aria-labelledby="rr-goal-history">
  <header className="rr-goal-head"><h2 id="rr-goal-history"><CalendarDays size={19} aria-hidden="true"/>{t("阅读日历")}</h2>
   {data&&activeDates.length>0&&<span>{t('当月有阅读 {count} 天',{count:activeDates.length})} · {elapsed(activeDates.reduce((sum,date)=>sum+(data.daily[date]??0),0),t)}</span>}
  </header>
  <div className="rr-goal-month-tools">
   <div className="rr-goal-month-nav">
    <button className="rr-icon-button" type="button" aria-label={t('上个月')} disabled={displayMonth<='0001-01'} onClick={()=>change(shiftMonth(displayMonth,-1))}><ChevronLeft size={17} aria-hidden="true"/></button>
    <h3 aria-live="polite">{monthLabel}</h3>
    <button className="rr-icon-button" type="button" aria-label={t('下个月')} disabled={displayMonth>=currentMonth} onClick={()=>change(shiftMonth(displayMonth,1))}><ChevronRight size={17} aria-hidden="true"/></button>
   </div>
   {displayMonth!==currentMonth&&<button className="rr-link" type="button" onClick={()=>change(null)}>{t('回到本月')}</button>}
  </div>
  {loading&&!data&&<p className="sr-only" role="status">{t('正在加载阅读记录…')}</p>}
   <div className="rr-goal-days" role="group" aria-label={t("选择日期查看阅读时长")}>
    {Array.from({length:7},(_,i)=><span className="rr-goal-weekday" key={i} aria-hidden="true">{weekdays.format(new Date(Date.UTC(2024,0,i+1)))}</span>)}
    {Array.from({length:(first.getUTCDay()+6)%7},(_,i)=><span key={'gap-'+i} aria-hidden="true"/>)}
    {dates.map((date,i)=>{
     const seconds=daily?.[date]??0;
     return <button key={date} type="button" ref={node=>{if(node)buttons.current.set(date,node);else buttons.current.delete(date);}}
      tabIndex={selected===date?0:-1} aria-pressed={selected===date} aria-current={date===today?'date':undefined}
      aria-label={dayText(date)+(seconds>0?t('，')+elapsed(seconds,t):'')+(date===today?t("，今天"):'')}
      data-activity={seconds===0?'none':seconds<600?'some':seconds<1800?'more':'most'}
      onKeyDown={event=>keys(event,i)} onClick={()=>setSelection(date)}>
      <time dateTime={date}>{i+1}</time>{seconds>0&&<i className="rr-goal-read-dot" aria-hidden="true"/>}
     </button>;
    })}
    {allDates.slice(dates.length).map(date=><span className="rr-goal-future-date" key={date}><time dateTime={date}>{Number(date.slice(-2))}</time></span>)}
   </div>
   <div role="status">{selectedSeconds>0&&<div className="rr-goal-day-detail">
    <span>{selected===today?t("今天 · "):''}{dayText(selected)}</span>
    <strong>{elapsed(selectedSeconds,t)}</strong>
   </div>}</div>
   {error&&<div className="rr-goal-day-detail"><p role="alert">{t('暂时无法读取这个月的记录。')}</p><button className="rr-button" type="button" onClick={()=>void refresh()}>{t('重试')}</button></div>}
 </section>;
}
