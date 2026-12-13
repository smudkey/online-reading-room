export const sitePreferencesKey='nas-reader.site-preferences.v1';
export const siteThemes=['system','pine','paper','night'] as const;
export const siteLocales=['zh-CN','en'] as const;
export type SiteTheme=(typeof siteThemes)[number];
export type SiteLocale=(typeof siteLocales)[number];
export type SitePalette=Exclude<SiteTheme,'system'>;
export type SitePreferences={theme:SiteTheme;locale:SiteLocale};
export type MessageValues=Record<string,string|number>;

export function browserLocale(languages:readonly string[]):SiteLocale{
 for(const language of languages){
  if(/^zh(?:-|$)/i.test(language))return 'zh-CN';
  if(/^en(?:-|$)/i.test(language))return 'en';
 }
 return 'zh-CN';
}
export function readSitePreferences(raw:string|null,languages:readonly string[]):SitePreferences{
 let saved:Partial<SitePreferences>|null=null;
 try{saved=raw?JSON.parse(raw):null;}catch{/* invalid storage falls back to defaults */}
 return {
  theme:siteThemes.includes(saved?.theme as SiteTheme)?saved!.theme!:'system',
  locale:siteLocales.includes(saved?.locale as SiteLocale)?saved!.locale!:browserLocale(languages),
 };
}
export const sitePalette=(theme:SiteTheme,dark:boolean):SitePalette=>theme==='system'?(dark?'night':'pine'):theme;
export function resolveMessage(source:string,messages:Readonly<Record<string,string>>,values:MessageValues={}){
 const message=Object.hasOwn(messages,source)?messages[source]:source;
 return message.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g,(token,key:string)=>Object.hasOwn(values,key)?String(values[key]):token);
}
