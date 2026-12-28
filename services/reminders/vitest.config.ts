import { defineConfig } from 'vitest/config';

/**
 * Vitest config for `@gym/reminders`.
 *
 * Tests run under Node with in-memory fakes for DynamoDB, the
 * reminder-channel sender, the clock, the id generator and the HTTP
 * client that talks to the progress service's internal route.
 */
export default defineConfig({
  test: {
    include: ['../../tests/reminders/**/*.test.ts'],
    environment: 'node',
    globals: false,
  },
});
