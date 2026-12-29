import { useEffect, useState } from 'react';
import { isNativeAndroid } from './nativeBridge';

interface ImeEventDetail {
  open?: boolean;
  heightDp?: number;
}

/**
 * Tracks whether the OS soft keyboard (IME) is currently visible.
 * - On native Android Capacitor builds: driven directly by WindowInsetsCompat.Type.ime()
 *   pushed from MainActivity.java (`incomecheck:ime` event + `data-keyboard-open`).
 * - On mobile web / PWA: uses VisualViewport height shrinkage (> 130px) while an editable
 *   input is focused so desktop / headless mobile viewports never falsely report IME open.
 */
export function useKeyboardOpen(): boolean {
  const [keyboardOpen, setKeyboardOpen] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return document.documentElement.dataset.keyboardOpen === 'true';
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onNativeIme = (event: Event) => {
      const custom = event as CustomEvent<ImeEventDetail>;
      const isOpen = Boolean(custom.detail?.open);
      setKeyboardOpen(isOpen);
    };

    window.addEventListener('incomecheck:ime', onNativeIme);

    // On native Android, MainActivity IME insets are authoritative.
    if (isNativeAndroid()) {
      setKeyboardOpen(document.documentElement.dataset.keyboardOpen === 'true');
      return () => {
        window.removeEventListener('incomecheck:ime', onNativeIme);
      };
    }

    const vv = window.visualViewport;
    if (!vv) {
      return () => {
        window.removeEventListener('incomecheck:ime', onNativeIme);
      };
    }

    let baselineHeight = Math.max(window.innerHeight, vv.height);

    const evaluateViewport = () => {
      const currentHeight = Math.min(window.innerHeight, vv.height);
      if (Math.max(window.innerHeight, vv.height) > baselineHeight) {
        baselineHeight = Math.max(window.innerHeight, vv.height);
      }
      const delta = baselineHeight - currentHeight;
      const activeTag = document.activeElement?.tagName ?? '';
      const isEditableFocused =
        activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
      const nextOpen = delta > 120 && isEditableFocused;
      document.documentElement.dataset.keyboardOpen = nextOpen ? 'true' : 'false';
      setKeyboardOpen(nextOpen);
    };

    const onWindowResize = () => {
      if (window.innerHeight > baselineHeight) {
        baselineHeight = window.innerHeight;
      }
      evaluateViewport();
    };

    vv.addEventListener('resize', evaluateViewport);
    window.addEventListener('resize', onWindowResize);
    window.addEventListener('focusout', evaluateViewport);

    return () => {
      window.removeEventListener('incomecheck:ime', onNativeIme);
      vv.removeEventListener('resize', evaluateViewport);
      window.removeEventListener('resize', onWindowResize);
      window.removeEventListener('focusout', evaluateViewport);
    };
  }, []);

  return keyboardOpen;
}
