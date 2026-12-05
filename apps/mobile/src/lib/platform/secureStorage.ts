// Native (iOS/Android) secret storage: expo-secure-store = iOS Keychain / Android Keystore.
// Secrets use requireAuthentication (biometrics/passcode on every read) where the device supports it,
// and are bound to this device (WHEN_UNLOCKED_THIS_DEVICE_ONLY: not in backups, not migrated).
import * as SecureStore from 'expo-secure-store';
import type { Protection, SecretStorage } from '@/lib/wallet/keystore';

const base: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

function authOpts(prompt?: string): SecureStore.SecureStoreOptions {
  return { ...base, requireAuthentication: true, ...(prompt ? { authenticationPrompt: prompt } : {}) };
}

export function createSecretStorage(): SecretStorage {
  let protection: Protection = 'keystore';
  return {
    get protection() {
      return protection;
    },
    async get(key, opts) {
      if (opts?.auth) {
        try {
          return await SecureStore.getItemAsync(key, authOpts(opts.prompt));
        } catch (e) {
          // item may have been stored without requireAuthentication (no biometrics enrolled)
          const plain = await SecureStore.getItemAsync(key, base).catch(() => null);
          if (plain !== null) return plain;
          throw e;
        }
      }
      return SecureStore.getItemAsync(key, base);
    },
    async set(key, value, opts) {
      if (opts?.auth) {
        let canAuth = false;
        try {
          canAuth = SecureStore.canUseBiometricAuthentication();
        } catch {
          canAuth = false;
        }
        if (canAuth) {
          try {
            await SecureStore.setItemAsync(key, value, authOpts(opts.prompt));
            protection = 'biometric-keystore';
            return protection;
          } catch {
            // e.g. Expo Go without the Face ID entitlement: fall back to keystore + app-level auth
          }
        }
        await SecureStore.setItemAsync(key, value, base);
        protection = 'keystore';
        return protection;
      }
      await SecureStore.setItemAsync(key, value, base);
      return protection;
    },
    async remove(key) {
      await SecureStore.deleteItemAsync(key, base);
    },
  };
}
