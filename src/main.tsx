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

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const rootEl = document.documentElement;
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      rootEl.classList.add('is-kb-nav');
    }
  });
  window.addEventListener(
    'pointerdown',
    () => {
      rootEl.classList.remove('is-kb-nav');
    },
    { passive: true }
  );

  // Translate mouse wheel vertical scroll to horizontal scroll on horizontally scrollable chip rows
  window.addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || e.ctrlKey) return;
      const target = e.target instanceof Element ? e.target.closest('.chip-wrap.is-velvet-chips') : null;
      if (!(target instanceof HTMLElement)) return;
      if (target.scrollWidth <= target.clientWidth + 2) return;
      const prevLeft = target.scrollLeft;
      target.scrollLeft += e.deltaY;
      if (target.scrollLeft !== prevLeft) {
        e.preventDefault();
      }
    },
    { passive: false }
  );
}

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
