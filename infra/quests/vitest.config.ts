import { defineConfig } from 'vitest/config';

/**
 * Vitest configuration for @gym/infra-quests.
 *
 * `server.deps.external: [/aws-cdk-lib/]` externalises aws-cdk-lib
 * so Vite does not try to rewrite its bundled `./core` relative
 * require, mirroring the other infra packages.
 */
export default defineConfig({
  test: {
    include: ['../../tests/infra-quests/**/*.test.ts'],
    environment: 'node',
    globals: false,
    server: {
      deps: {
        external: [/aws-cdk-lib/],
      },
    },
  },
});
