import { defineConfig } from 'vitest/config';

/**
 * Vitest configuration for @gym/infra-budget.
 *
 * Tests cover pure helper classes under `lib/` (BudgetEmail) and a
 * synth-time snapshot of the stack (BudgetStack). CDK synthesises
 * against the `aws-cdk-lib` test harness; no AWS account is required.
 *
 * `server.deps.external: [/aws-cdk-lib/]` tells vitest's dev server
 * to let Node resolve aws-cdk-lib rather than running it through
 * Vite's ESM pipeline. aws-cdk-lib is a bundled CJS package with
 * non-standard internal `./core` requires that Vite cannot rewrite,
 * so externalising it is the only configuration that lets the real
 * stack synthesise under vitest.
 */
export default defineConfig({
  test: {
    include: ['../../tests/infra-budget/**/*.test.ts'],
    environment: 'node',
    globals: false,
    server: {
      deps: {
        external: [/aws-cdk-lib/],
      },
    },
  },
});
