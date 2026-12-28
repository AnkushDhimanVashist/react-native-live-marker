// Loads the library straight from ../src, so edits show up without a build.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const root = path.resolve(__dirname, '..');
const config = getDefaultConfig(__dirname);

config.watchFolders = [...(config.watchFolders ?? []), root];

// The library has its own node_modules for tests. Its source must use the
// app's copies instead, or there would be two Reacts.
const librarySource = path.join(root, 'src') + path.sep;
const appEntry = path.join(__dirname, 'index.ts');

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'react-native-live-marker') {
    return { type: 'sourceFile', filePath: path.join(root, 'src', 'index.ts') };
  }
  const fromLibrary = context.originModulePath.startsWith(librarySource);
  if (fromLibrary && !moduleName.startsWith('.')) {
    return context.resolveRequest({ ...context, originModulePath: appEntry }, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
