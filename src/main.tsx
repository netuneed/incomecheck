import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/manrope/300.css';
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import './styles/app.css';
import { App } from './App';
import {
  hideNativeSplashAfterFirstFrame,
  initNativeUi,
  isNativePlatform
} from './lib/nativeBridge';

if (isNativePlatform()) {
  void initNativeUi();
} else if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  void import('virtual:pwa-register')
    .then(({ registerSW }) => {
      registerSW({ immediate: true });
    })
    .catch(() => {
      // ignore in environments without PWA plugin virtual module
    });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

hideNativeSplashAfterFirstFrame();
