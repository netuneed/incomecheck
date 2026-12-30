import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const pkg = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
) as { version?: string };

const buildFlavor = process.env.VITE_BUILD_FLAVOR === 'play' ? 'play' : 'direct';

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version ?? '0.9.6'),
    __BUILD_FLAVOR__: JSON.stringify(buildFlavor)
  },
  plugins: [
    react(),
    VitePWA({
      injectRegister: null,
      registerType: 'autoUpdate',
      includeAssets: [
        'favicon.svg',
        'fonts/Bounded-SemiBold.otf',
        'fonts/Bounded-Bold.otf',
        'icons/icon-192.svg',
        'icons/icon-512.svg',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/apple-touch-icon.png'
      ],
      manifest: {
        name: 'IncomeCheck',
        short_name: 'IncomeCheck',
        description: 'Личный учет фактического дохода, ожидаемых выплат и расходников',
        theme_color: '#000000',
        background_color: '#000000',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable'
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          },
          {
            src: '/icons/icon-192.svg',
            sizes: '192x192',
            type: 'image/svg+xml',
            purpose: 'any'
          },
          {
            src: '/icons/icon-512.svg',
            sizes: '512x512',
            type: 'image/svg+xml',
            purpose: 'any'
          }
        ]
      },
      workbox: {
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigateFallbackDenylist: [
          /^\/api\//,
          /^\/assets\//,
          /^\/privacy(?:\/|$)/,
          /^\/delete-account(?:\/|$)/,
          /^\/auth\/telegram(?:\/|$)/
        ],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
            handler: 'NetworkOnly'
          }
        ]
      }
    })
  ],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: false
      },
      '/privacy': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: false
      },
      '/delete-account': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: false
      },
      '/auth/telegram': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: false
      }
    }
  }
});
