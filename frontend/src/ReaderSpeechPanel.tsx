import {useState} from 'react';
import {ListStart,Volume2,X} from 'lucide-react';
import {IconButton} from './components';
import {readingSpeechRates} from './readingSpeechSession';
import type {useReaderSpeech} from './readerSpeech';
import {languageLabel,voiceStyles} from './readingVoices';
import type {SpeechParagraph} from './readerSpeechText';

export default function ReaderSpeechPanel({speech,onClose,canRead,selection,surfaceKey,paragraphs,onStartParagraph}:{speech:ReturnType<typeof useReaderSpeech>;onClose:()=>void;canRead:boolean;selection?:string;surfaceKey?:string;paragraphs:()=>SpeechParagraph[];onStartParagraph:(offset:number)=>void}){
 const {settings,catalog,preview}=speech;
 const mode=voiceStyles.find(item=>item.id===settings.style);
 const idle=speech.phase==='idle';
 const [choosingScreen,setChoosingScreen]=useState<string>();
 const choosing=!!surfaceKey&&choosingScreen===surfaceKey;
 const parts=choosing?paragraphs():[];
 const known=(id:string)=>catalog.voices.some(voice=>voice.id===id);
 const voices=catalog.voices.map(voice=><option key={voice.id} value={voice.id}>{voice.name} · {languageLabel(voice.lang)}{voice.premium?' · 高质量':''}</option>);
 const notice=catalog.message??(catalog.loading?'正在读取系统音色…':catalog.voices.length===1?'设备只有 1 种可用音色。可在系统设置中安装更多离线语音。':
  catalog.voices.length?catalog.voices.length+' 种系统音色。部分语音引擎会让同一语言的多个选项使用相近的声音。':'未找到可选音色，可在系统设置中安装离线语音后刷新。');
 const unavailable=(id:string)=>id&&!known(id)?<option value={id} disabled>已选音色暂不可用</option>:null;
 return <aside className="reader-panel note-panel reader-listen-panel" aria-label="本地朗读">
  <div className="section-heading"><h2>本地朗读</h2><IconButton label="关闭朗读面板" onClick={onClose}><X size={18}/></IconButton></div>
  <div className="reader-listen-controls">{idle?<button className="primary" onClick={()=>speech.start(selection)} disabled={!canRead}>{selection?'朗读选中文字':speech.continuous?'从当前屏开始':'朗读本屏'}</button>:
   <><button onClick={speech.phase==='paused'?speech.resume:speech.pause}>{speech.phase==='paused'?'继续朗读':'暂停朗读'}</button><button onClick={speech.stop}>停止朗读</button></>}</div>
  {surfaceKey&&<div className="reader-speech-jump">
   <button type="button" aria-expanded={choosing} aria-controls={choosing?'reader-speech-paragraphs':undefined} onClick={()=>setChoosingScreen(choosing?undefined:surfaceKey)} disabled={!canRead}><ListStart size={17} aria-hidden="true"/>从段落开始</button>
   {choosing&&<div id="reader-speech-paragraphs"><p className="fine">选择本屏的一段，从那里开始朗读。</p>
    {parts.length>0?<ol className="reader-speech-paragraphs">{parts.map((item,index)=><li key={item.start}><button type="button" onClick={()=>{setChoosingScreen(undefined);onStartParagraph(item.start);}}><small aria-hidden="true">{index+1}</small><span>{item.label}</span></button></li>)}</ol>:<p className="fine">本屏暂时没有可朗读的段落。</p>}
   </div>}
  </div>}
  <fieldset className="reader-listen-options"><legend>播放设置</legend>
   <label className="reader-toggle"><span>连续朗读</span><input type="checkbox" checked={speech.continuous} disabled={!idle} onChange={event=>speech.setContinuous(event.target.checked)}/></label>
   <label className="reader-toggle"><span>逐句高亮</span><input type="checkbox" checked={speech.follow} disabled={!surfaceKey} onChange={event=>speech.setFollow(event.target.checked)}/></label>
   {!surfaceKey&&<p className="fine reader-speech-follow-hint">切换到文字重排后，可逐句高亮和从段落开始。</p>}
   <label className="reader-listen-speed"><span>语速</span><select aria-label="朗读语速" value={speech.rate} onChange={event=>speech.setRate(+event.target.value)}>{readingSpeechRates.map(rate=><option key={rate} value={rate}>{rate}×</option>)}</select></label>
  </fieldset>
  <fieldset className="reader-listen-options reader-voice-options" disabled={!idle}><legend>音色与风格</legend>
   <label>朗读风格<select aria-label="朗读风格" value={settings.style} onChange={event=>speech.saveVoice({style:voiceStyles.find(item=>item.id===event.target.value)?.id??'natural'})}>
    {voiceStyles.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
   </select></label>
   <p className="fine">{mode?.hint}</p>
   <div className="reader-voice-row">
    <label>旁白音色<select aria-label="旁白音色" value={settings.narrator} onChange={event=>speech.saveVoice({narrator:event.target.value})}><option value="">自动选择</option>{unavailable(settings.narrator)}{voices}</select></label>
    <button type="button" className="reader-voice-preview" onClick={()=>speech.playPreview('narration')} aria-label={preview.role==='narration'?'停止试听旁白':'试听旁白'}><Volume2 size={16} aria-hidden="true"/>{preview.role==='narration'?'停止':'试听'}</button>
   </div>
   <div className="reader-voice-row">
    <label>对白音色<select aria-label="对白音色" value={settings.dialogue} onChange={event=>speech.saveVoice({dialogue:event.target.value})}><option value="">与旁白相同</option>{unavailable(settings.dialogue)}{voices}</select></label>
    <button type="button" className="reader-voice-preview" onClick={()=>speech.playPreview('dialogue')} aria-label={preview.role==='dialogue'?'停止试听对白':'试听对白'}><Volume2 size={16} aria-hidden="true"/>{preview.role==='dialogue'?'停止':'试听'}</button>
   </div>
   <p className="fine">风格改变语速和语调，音色决定使用哪一种系统语音。标有引号的对白可单独设置音色。</p>
   <div className="reader-voice-status"><small>{notice}</small><button type="button" className="text-button" disabled={catalog.loading} onClick={speech.refreshVoices}>刷新音色</button></div>
   {preview.message&&<p role="status">{preview.message}</p>}
  </fieldset>
  <p className="fine reader-listen-tip">在设备上合成语音。扫描页需先识别文字。</p>
  <p role="status">{speech.message||(speech.sentence&&speech.sentences?'本屏第 '+speech.sentence+' / '+speech.sentences+' 句':'')}</p>
 </aside>;
}
