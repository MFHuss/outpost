// Metro in the pnpm monorepo. Expo's default config already watches the
// workspace root and follows pnpm's symlinks; this file only adds singletons.
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Shared packages resolve their own copies of React and TanStack Query (for
// example @outpost/api-client pulls in openapi-react-query). Two copies of
// React in one bundle break hooks, so these always come from this app.
const SINGLETONS = ['react', 'react-native', '@tanstack/react-query'];
const appOrigin = path.join(__dirname, 'package.json');

const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstream ?? context.resolveRequest;
  const singleton = SINGLETONS.some((s) => moduleName === s || moduleName.startsWith(`${s}/`));
  return singleton
    ? resolve({ ...context, originModulePath: appOrigin }, moduleName, platform)
    : resolve(context, moduleName, platform);
};

module.exports = config;
