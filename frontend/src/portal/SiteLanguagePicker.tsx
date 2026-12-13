import {Globe} from 'lucide-react';
import {useSitePreferences} from '../sitePreferences';
import HeaderChoice from './HeaderChoice';

const options=[{value:'zh-CN',label:'简体中文',lang:'zh-CN'},{value:'en',label:'English',lang:'en'}] as const;

export default function SiteLanguagePicker({mobile=false}:{mobile?:boolean}){
 const {locale,setLocale,t}=useSitePreferences();
 return <HeaderChoice label={t('界面语言')} icon={<Globe size={19} aria-hidden="true"/>} shortLabel={locale==='en'?'EN':'中文'}
  mobile={mobile} options={options} value={locale} onChoose={setLocale}/>;
}
