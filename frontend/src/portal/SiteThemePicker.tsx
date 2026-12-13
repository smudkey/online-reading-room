import {Palette} from 'lucide-react';
import {useSitePreferences} from '../sitePreferences';
import {siteThemes,type SiteTheme} from '../sitePreferencesModel';
import HeaderChoice from './HeaderChoice';

const names:Record<SiteTheme,string>={system:'跟随系统',pine:'松绿',paper:'暖纸',night:'夜间'};

export default function SiteThemePicker({mobile=false}:{mobile?:boolean}){
 const {theme,setTheme,t}=useSitePreferences();
 return <HeaderChoice label={t('网站主题')} icon={<Palette size={19} aria-hidden="true"/>} mobile={mobile}
  options={siteThemes.map(value=>({value,label:t(names[value]),swatch:value}))} value={theme} onChoose={setTheme}/>;
}
