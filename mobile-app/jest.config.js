const jestExpoPreset = require('jest-expo/jest-preset.js');

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/test/setup.ts'],
  collectCoverageFrom: ['app/**/*.{ts,tsx}', 'components/**/*.{ts,tsx}', 'lib/**/*.{ts,tsx}', 'store/**/*.{ts,tsx}'],
  // Keep the preset's own @/ alias + RN internals mapping, and stub out the web-only
  // CSS import (bundlers handle it; Jest has no CSS loader).
  moduleNameMapper: {
    // Must come before the preset's "@/*" alias below, or that rule matches first
    // and resolves straight to the real .css file instead of this stub.
    '\\.css$': '<rootDir>/test/mocks/style-mock.js',
    // AsyncStorage's native module isn't available under Jest (store/cart.ts
    // persistence) — redirect to the package's own jest mock instead of asking
    // every test file to jest.mock() it individually.
    '^@react-native-async-storage/async-storage$':
      '<rootDir>/node_modules/@react-native-async-storage/async-storage/jest/async-storage-mock.js',
    ...jestExpoPreset.moduleNameMapper,
  },
  // jest-expo's default transform only matches .js/.jsx/.ts/.tsx, so ESM-only packages
  // shipped as .mjs (pulled in transitively by MSW) are never transformed. Reuse the
  // preset's own babel-jest transformer for those files too.
  transform: {
    ...jestExpoPreset.transform,
    '\\.mjs$': jestExpoPreset.transform['\\.[jt]sx?$'],
  },
  // jest-expo's default ignores all of node_modules except the RN/Expo packages it lists.
  // MSW pulls in a couple of ESM-only packages (no CommonJS build at all), so they need to
  // be transformed too instead of being skipped.
  transformIgnorePatterns: [
    '/node_modules/(?!(.pnpm|react-native|@react-native|@react-native-community|expo|@expo|@expo-google-fonts|react-navigation|@react-navigation|@sentry/react-native|native-base|standard-navigation|rettime|@open-draft/deferred-promise|until-async))',
  ],
};
