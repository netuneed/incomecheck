/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

declare const __APP_VERSION__: string;
declare const __BUILD_FLAVOR__: 'direct' | 'play';

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_BUILD_FLAVOR?: 'direct' | 'play';
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
