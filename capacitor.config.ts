import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'ru.incomecheck.app',
  appName: 'IncomeCheck',
  webDir: 'dist',
  backgroundColor: '#000000',
  server: {
    androidScheme: 'https',
    cleartext: false
  },
  android: {
    backgroundColor: '#000000',
    adjustMarginsForEdgeToEdge: 'disable'
  },
  plugins: {
    SplashScreen: {
      backgroundColor: '#000000',
      launchShowDuration: 1500,
      launchAutoHide: true,
      launchFadeOutDuration: 180,
      showSpinner: false,
      splashFullScreen: false,
      splashImmersive: false
    },
    StatusBar: {
      style: 'DARK',
      overlaysWebView: true
    },
    LocalNotifications: {
      smallIcon: 'ic_stat_plus',
      iconColor: '#8AB99E'
    }
  }
};

export default config;
