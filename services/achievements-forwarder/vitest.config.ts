import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['../../tests/achievements-forwarder/**/*.test.ts'],
    environment: 'node',
    globals: false,
  },
});
