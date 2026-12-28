import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const mock = (name: string) => fileURLToPath(new URL(`./test/mocks/${name}.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^react-native$/, replacement: mock('react-native') },
      { find: /^react-native-maps$/, replacement: mock('react-native-maps') },
    ],
  },
  test: { include: ['test/**/*.test.{ts,tsx}'] },
});
