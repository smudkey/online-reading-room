// Apply saved appearance before React loads; this is also safe under the site's CSP.
{
  let saved;
  try { saved = JSON.parse(localStorage.getItem('nas-reader.site-preferences.v1') || '{}'); } catch { saved = {}; }
  const choice = saved?.theme;
  const theme = ['pine', 'paper', 'night'].includes(choice) ? choice : (matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'pine');
  document.documentElement.dataset.portalTheme = theme;
  const languages = navigator.languages || [navigator.language || ''];
  const preferred = languages.find(value => /^(zh|en)(-|$)/i.test(value)) || '';
  const locale = ['zh-CN', 'en'].includes(saved?.locale) ? saved.locale : (/^en/i.test(preferred) ? 'en' : 'zh-CN');
  document.documentElement.lang = locale;
  document.querySelector('link[rel=manifest]')?.setAttribute('href', locale === 'en' ? '/manifest.en.webmanifest' : '/manifest.webmanifest');
  if (locale === 'en') document.title = 'Reading Room';
}
