import { defineConfig } from 'vitest/config';

/**
 * Vitest configuration for @gym/infra-achievements-forwarder.
 *
 * `server.deps.external: [/aws-cdk-lib/]` externalises aws-cdk-lib
 * so Vite does not try to rewrite its bundled `./core` relative
 * require (see infra/budget/vitest.config.ts for the same workaround).
 */
export default defineConfig({
  test: {
    include: ['../../tests/infra-achievements-forwarder/**/*.test.ts'],
    environment: 'node',
    globals: false,
    server: {
      deps: {
        external: [/aws-cdk-lib/],
      },
    },
  },
});
