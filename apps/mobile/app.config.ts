// Expo app config. The web base path is configurable for GitHub Pages:
//   STE_WEB_BASE_URL=/Jack/app npx expo export --platform web
// (empty = served from the domain root, e.g. `npx expo start --web`).
import type { ConfigContext, ExpoConfig } from 'expo/config';

const BG = '#0E0F13';

export default ({ config }: ConfigContext): ExpoConfig => {
  const baseUrl = (process.env.STE_WEB_BASE_URL ?? '').replace(/\/+$/, '');
  return {
    ...config,
    name: 'Scroll to Earn',
    slug: 'scroll-to-earn',
    version: '0.1.0',
    orientation: 'portrait',
    icon: './assets/images/icon.png',
    scheme: 'scrolltoearn',
    userInterfaceStyle: 'dark',
    backgroundColor: BG,
    ios: {
      bundleIdentifier: 'app.scrolltoearn.testnet',
      supportsTablet: false,
      infoPlist: {
        NSFaceIDUsageDescription: 'Face ID protects your on-device wallet key and confirms transfers.',
        NSPhotoLibraryUsageDescription: 'Pick a photo or video to post.',
        NSCameraUsageDescription: 'Take a photo or video to post.',
      },
    },
    android: {
      package: 'app.scrolltoearn.testnet',
      adaptiveIcon: {
        backgroundColor: BG,
        foregroundImage: './assets/images/android-icon-foreground.png',
        backgroundImage: './assets/images/android-icon-background.png',
        monochromeImage: './assets/images/android-icon-monochrome.png',
      },
      predictiveBackGestureEnabled: false,
    },
    web: {
      output: 'single',
      favicon: './assets/images/favicon.png',
      name: 'Scroll to Earn (testnet)',
      backgroundColor: BG,
      themeColor: BG,
      lang: 'ka',
    },
    plugins: [
      'expo-router',
      'expo-secure-store',
      [
        'expo-local-authentication',
        { faceIDPermission: 'Face ID protects your on-device wallet key and confirms transfers.' },
      ],
      [
        'expo-image-picker',
        { photosPermission: 'Pick a photo or video to post.', cameraPermission: 'Take a photo or video to post.' },
      ],
      'expo-video',
      [
        'expo-splash-screen',
        { backgroundColor: BG, image: './assets/images/splash-icon.png', imageWidth: 120 },
      ],
      'expo-font',
    ],
    experiments: {
      typedRoutes: false,
      ...(baseUrl ? { baseUrl } : {}),
    },
    extra: {
      ...(config.extra ?? {}),
    },
  };
};
