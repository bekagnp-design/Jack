# apps/mobile (placeholder)

OWNER: mobile agent. This folder is intentionally empty apart from this file.

The mobile agent creates the Expo app here itself, for example:

```bash
cd apps && npx create-expo-app@latest mobile --template blank-typescript --no-install
# then set "name": "@ste/mobile" in apps/mobile/package.json and run `npm install` at the repo root
```

Contract (see docs/SYSTEM.md, docs/ARCHITECTURE.md, docs/API.md):
- Package name `@ste/mobile`, depends on `"@ste/core": "0.1.0"` (workspace).
- Georgian UI by default, English option.
- Backend switch: real node RPC + server URLs, or **demo mode** = `createSimulator()` from `@ste/core`
  running in-app, wrapped by `createRpcHandler()` so the app uses ONE `RpcClient` either way.
- Keys: generated on device (`generatePrivateKey` from `@ste/core`), stored with expo-secure-store
  (`requireAuthentication: true`), unlocked with expo-local-authentication. Never sent anywhere.
- React Native needs `crypto.getRandomValues`: install and import `react-native-get-random-values`
  (or expo-crypto's polyfill) before importing `@ste/core`.
- Metro must resolve `@ste/core` from source: add `"@ste/source"` to `resolver.unstable_conditionNames`
  in metro.config.js (or build core first with `npm run build -w @ste/core`).
- Web export: `npx expo export --platform web`.
- Add `"test"` script (jest-expo or vitest) so the root `npm test` runs it.
