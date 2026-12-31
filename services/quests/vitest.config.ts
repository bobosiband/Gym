import { defineConfig } from 'vitest/config';

/**
 * Vitest config for `@gym/quests`. Tests live under
 * `tests/quests/` at the repo root to match the sibling services.
 */
export default defineConfig({
  test: {
    include: ['../../tests/quests/**/*.test.ts'],
    environment: 'node',
    globals: false,
  },
});
