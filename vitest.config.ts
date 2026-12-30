import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: { alias: { nsh: new URL('./tests/nativeStub.ts', import.meta.url).pathname.replace(/^\/(\w:)/, '$1') } },
  test: { include: ['*.test.ts', 'services/**/*.test.ts', 'components/**/*.test.ts'] },
});
