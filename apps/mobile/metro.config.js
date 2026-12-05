// Metro config for the npm-workspaces monorepo.
// - `@ste/core` is consumed from SOURCE through its "@ste/source" export condition (no build step).
// - core uses ESM-style relative imports with a `.js` extension that point at `.ts` files
//   (`import { x } from './y.js'`); Metro does not map those by default, so we retry as `.ts`.
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const coreSrc = path.resolve(__dirname, '../../packages/core/src') + path.sep;

config.resolver.unstable_enablePackageExports = true;
config.resolver.unstable_conditionNames = [
  ...new Set([...(config.resolver.unstable_conditionNames ?? ['require', 'default']), '@ste/source']),
];

const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstream ?? context.resolveRequest;
  if (moduleName.startsWith('.') && moduleName.endsWith('.js') && context.originModulePath.startsWith(coreSrc)) {
    try {
      return resolve(context, moduleName.slice(0, -3) + '.ts', platform);
    } catch {
      // fall through to the normal resolution
    }
  }
  return resolve(context, moduleName, platform);
};

module.exports = config;
