import { defineConfig } from 'vitest/config';

/**
 * Vitest config for `@gym/infra-reminders`. Tests live under
 * `tests/infra-reminders/` at the repo root to match the sibling
 * CDK stacks.
 */
export default defineConfig({
  test: {
    include: ['../../tests/infra-reminders/**/*.test.ts'],
    environment: 'node',
    globals: false,
  },
});
