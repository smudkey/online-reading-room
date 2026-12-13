import React from 'react';
import {createRoot} from 'react-dom/client';
import './styles.css';
import App from './WebApp';
import {SitePreferencesProvider} from './sitePreferences';
import './portal/siteAppearance.css';
createRoot(document.getElementById('root')!).render(<React.StrictMode><SitePreferencesProvider><App/></SitePreferencesProvider></React.StrictMode>);
