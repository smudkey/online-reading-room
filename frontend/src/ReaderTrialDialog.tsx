import {useRef,useState} from 'react';
import {Copy} from 'lucide-react';
import {Dialog} from './components';
import {useSitePreferences} from './sitePreferences';

const wechat=(import.meta.env.VITE_TRIAL_CONTACT_WECHAT as string|undefined)?.trim()||'';

export default function ReaderTrialDialog({ended,onClose,onRefresh}:{ended:boolean;onClose:()=>void;onRefresh:()=>void}){
 const {t}=useSitePreferences();
 const field=useRef<HTMLInputElement>(null);
 const [feedback,setFeedback]=useState('');
 const copy=async()=>{
  try{await navigator.clipboard.writeText(wechat);setFeedback(t('微信号已复制。'));}
  catch{field.current?.focus();field.current?.select();setFeedback(t('微信号已选中，可手动复制。'));}
 };
 return <Dialog title={ended?t('试读结束'):t('获取全书阅读')} className="reader-trial-dialog" onClose={onClose} closeOnBackdrop>
  <p>{t(wechat?'添加管理员微信，发送书名和你的阅览室用户名，申请本书完整阅读授权。':'如需申请本书的完整阅读权限，请联系本站管理员。')}</p>
  {wechat&&<><div className="row wrap reader-trial-contact">
   <label>{t('管理员微信')}<input ref={field} readOnly value={wechat} onFocus={event=>event.currentTarget.select()}/></label>
   <button type="button" onClick={()=>void copy()}><Copy size={16} aria-hidden="true"/>{t('复制微信号')}</button>
  </div>
  <p role="status">{feedback}</p></>}
  <div className="row wrap">
   <button type="button" onClick={onClose}>{t('返回试读')}</button>
   <button type="button" className="primary" onClick={onRefresh}>{t('授权后刷新')}</button>
   <a className="web-link" href="#/membership">{t('开通 VIP 阅读全文')}</a>
  </div>
 </Dialog>;
}
