const dayMs=86_400_000,shanghaiOffset=8*60*60*1000;
export const DEFAULT_FREE_DURATION='15days';
export type FreeDuration=typeof DEFAULT_FREE_DURATION|'20days'|'30days'|'40days'|'custom';

export function shanghaiInput(utc:string){
 const stamp=Date.parse(utc);
 return Number.isFinite(stamp)?new Date(stamp+shanghaiOffset).toISOString().slice(0,16):'';
}

export function shanghaiDeadline(input:string){
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input))return;
 const stamp=Date.parse(input+':00+08:00');
 if(Number.isFinite(stamp))return new Date(stamp).toISOString().replace('.000Z','Z');
}

export function presetFreeUntil(duration:Exclude<FreeDuration,'custom'>,now=Date.now()){
 return shanghaiInput(new Date(now+Number.parseInt(duration,10)*dayMs).toISOString());
}

export function promotionDays(end:string,now=Date.now()){
 return Math.max(0,Math.ceil((Date.parse(end)-now)/dayMs));
}

export function promotionDate(end:string,locale:string){
 return new Intl.DateTimeFormat(locale==='en'?'en-US':'zh-CN',
  {dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Shanghai'}).format(Date.parse(end));
}
