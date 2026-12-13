import type {Preferences} from './api';

export type EpubLayout='reflow'|'vertical'|'fixed';
export type EpubTypography='publisher'|'custom';
export type EpubSpread='auto'|'single'|'double';
export type EpubWidth='auto'|'compact'|'fill';

export function epubColumns({width,mobile=false,layout,spread='auto',fontSize=20,margin=36}:{
 width:number;mobile?:boolean;layout:EpubLayout;spread?:EpubSpread;fontSize?:number;margin?:number;
}):1|2{
 if(mobile||layout!=='reflow'||spread==='single')return 1;
 // Auto keeps a generous text measure; an explicit preference can use narrower leaves.
 const manual=spread==='double';
 return width>=Math.max(manual?880:1200,2*((manual?16:22)*fontSize+2*margin)+64)?2:1;
}

export function epubPaperWidth({width,columns,fontSize=20,mobile=false,mode='auto',singleWidth=800}:{
 width:number;columns:1|2;fontSize?:number;mobile?:boolean;mode?:EpubWidth;singleWidth?:number|null;
}):number|null{
 if(mobile)return null;
 // Match the reading viewport's outer edge space; paper and pagination use
 // the same measured width, even when a sidebar reduces the reading area.
 const available=width>0?Math.floor(width-2*Math.min(48,Math.max(16,width*.03))):Infinity;
 if(mode==='fill'||columns===1&&singleWidth===null&&mode==='auto')return Number.isFinite(available)?Math.max(1,available):null;
 const autoLimit=Math.min(2600,Math.max(1760,1920+(fontSize-20)*48));
 const target=columns===2
  ?mode==='compact'?1240:Math.min(autoLimit,Math.max(1240,Math.round(width*.86)))
  :mode==='compact'?800:Math.min(1440,Math.max(480,singleWidth??800));
 return Math.max(1,Math.min(available,target));
}

export function epubStyleSheets(prefs:Preferences):[string,string]{
 const custom=prefs.epubTypography==='custom';
 // Publisher CSS may explicitly use dark ink. Keep a light fallback on night
 // mode so only darkening the shell cannot make the book text unreadable.
 const dark=custom&&prefs.theme==='dark',warm=prefs.theme==='warm';
 const paper=dark?'#20242c':warm?'#fff8e9':'#fff';
 const ink=dark?'#e5e8ee':warm?'#352d21':'#172033';
 const before='html{color:'+ink+';background-color:'+paper+'}';
 const selection='::selection{background:#e5cc8070}';
 if(!custom)return [before,selection];
 const font=prefs.font==='sans'?'sans-serif':'serif';
 const fontSize=Number.isFinite(prefs.fontSize)?Math.max(12,Math.min(48,prefs.fontSize!)):20;
 const line=Number.isFinite(prefs.lineHeight)?Math.max(1.3,Math.min(2.4,prefs.lineHeight!)):1.9;
 return [before,'html{color:'+ink+'!important;background-color:'+paper+'!important}body{font-size:'+fontSize+'px!important;line-height:'+line+'!important;font-family:'+font+'!important}'+selection];
}
