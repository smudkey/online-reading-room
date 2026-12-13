export type ReadingRole='narration'|'dialogue';
export type VoiceProfile={id:string;name:string;lang:string;premium?:boolean};
export const voiceStyles=[
 {id:'natural',label:'自然旁白',hint:'保持原本的语速和音调，适合长时间听书。'},
 {id:'story',label:'故事讲述',hint:'旁白放慢，对白、疑问和感叹更有起伏。'},
 {id:'clear',label:'清晰讲解',hint:'语速略慢，适合知识类书籍和学习内容。'},
 {id:'calm',label:'温柔舒缓',hint:'音调偏低，语速较缓。'},
 {id:'lively',label:'活力演绎',hint:'语调更明亮，感叹和对白更突出。'},
] as const;
export type VoiceStyle=typeof voiceStyles[number]['id'];
export type VoiceSettings={style:VoiceStyle;narrator:string;dialogue:string};
export type VoiceRender={voiceId?:string;pitch?:number;role?:ReadingRole};
export type ListReadingVoices=()=>Promise<VoiceProfile[]>;
const fit=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value));
export const voiceDefaults:VoiceSettings={style:'natural',narrator:'',dialogue:''};

export function readVoiceSettings(value:unknown):VoiceSettings{
 if(!value||typeof value!=='object')return voiceDefaults;
 const settings=value as Partial<VoiceSettings>;
 return {style:voiceStyles.find(item=>item.id===settings.style)?.id??'natural',
  narrator:typeof settings.narrator==='string'?settings.narrator.slice(0,200):'',
  dialogue:typeof settings.dialogue==='string'?settings.dialogue.slice(0,200):''};
}
export function availableVoiceProfiles(value:unknown):VoiceProfile[]{
 if(!Array.isArray(value))return [];
 const profiles=new Map<string,VoiceProfile>();
 for(const item of value){
  if(typeof item?.id!=='string'||!item.id||item.id.length>200||typeof item.name!=='string'||typeof item.lang!=='string'||profiles.has(item.id))continue;
  profiles.set(item.id,{id:item.id,name:item.name.slice(0,110),lang:item.lang.slice(0,35),premium:!!item.premium||/(enhanced|premium|natural|增强|優質|高级|高质量)/iu.test(item.name)});
 }
 const priority=(lang:string)=>/^zh[-_]?cn$/i.test(lang)?0:/^(zh|yue)/i.test(lang)?1:/^en/i.test(lang)?2:3;
 return [...profiles.values()].sort((a,b)=>priority(a.lang)-priority(b.lang)||Number(!!b.premium)-Number(!!a.premium)||a.name.localeCompare(b.name,'zh'));
}
export function languageLabel(lang:string){
 if(/^yue|zh[-_](HK|MO)/i.test(lang))return '粤语';
 if(/^zh[-_]TW/i.test(lang))return '中文（台湾）';
 if(/^zh/i.test(lang))return '中文';
 if(/^en/i.test(lang))return '英语';
 return lang;
}
export const voiceDirection=(settings:VoiceSettings,role:ReadingRole):string=>role==='dialogue'?settings.dialogue||settings.narrator:settings.narrator;
export const readingVoiceUnavailable='所选音色不可用。请选择其他音色，或在系统设置中安装后刷新。';
export function chooseReadingVoice<T extends {id:string;lang:string}>(voices:T[],language:'zh'|'en',selected=''):T|undefined{
 return selected?voices.find(item=>item.id===selected):
  voices.find(item=>item.lang.toLowerCase().startsWith(language)||(language==='zh'&&/^yue/i.test(item.lang)));
}
export function readingVoiceSample(language:'zh'|'en',role:ReadingRole):string[]{
 if(language==='zh')return role==='dialogue'?['我听见风从窗边吹过。','你也听见了吗？','故事才刚刚开始！']:
  ['夜色慢慢落下，窗边亮起了一盏灯。','窗外是谁在轻轻敲门？','原来是等了很久的朋友！'];
 return role==='dialogue'?['I heard the wind drift past the window.','Did you hear it too?','The story has only just begun!']:
  ['Night fell, and a lamp came on by the window.','Who was knocking so softly outside?','It was the friend we had been waiting for!'];
}
export function styledSpeech(text:string,rate:number,style:VoiceStyle,role:ReadingRole){
 const expressive=role==='dialogue';
 const question=/[？?][”’」』"]?$/u.test(text),exclaim=/[！!][”’」』"]?$/u.test(text);
 let speed=1,pitch=1;
 if(style==='clear'){speed=.9;pitch=question?1.08:1;}
 if(style==='calm'){speed=.8;pitch=question?.94:.87;}
 if(style==='story'){speed=question?.9:exclaim?1.02:expressive?.98:.89;pitch=(expressive?1.06:.96)+(question?.17:exclaim?.22:0);}
 if(style==='lively'){speed=1.15;pitch=(expressive?1.17:1.1)+(question?.1:exclaim?.16:0);}
 return {rate:Math.round(fit(rate*speed,.75,2)*100)/100,pitch:Math.round(fit(pitch,.85,1.3)*100)/100};
}
