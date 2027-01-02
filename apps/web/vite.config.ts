import { execSync } from 'node:child_process';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Resolve a short build identifier. Prefers the git SHA so each
 * deploy of the shell produces a distinct service-worker cache name;
 * falls back to a timestamp when the build runs outside a git
 * checkout (for example a Docker build context with no .git).
 */
function resolveBuildId(): string {
  try {
    return execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim().slice(0, 12);
  } catch {
    return `local-${Date.now().toString(36)}`;
  }
}

/**
 * Vite configuration for the Gym PWA shell.
 *
 * The build produces a single-page app rooted at `/index.html` and
 * copies the contents of `public/` verbatim. The service worker
 * source is bundled from `src/sw/` to `/sw.js`. Vercel is configured
 * via `vercel.json` to rewrite unknown paths back to `/index.html`
 * so client-side routing survives a direct URL hit or a page
 * refresh.
 *
 * `__BUILD_ID__` is injected into the service-worker bundle so each
 * deploy owns its own cache name. The old caches are deleted on
 * `activate`; see `src/sw/ServiceWorker.ts`.
 */
/**
 * Public URLs committed as defaults for the three optional services.
 * Vercel's env settings override these at build time (Vite reads
 * VITE_* from process.env before applying `define` fallbacks); the
 * values here are a safety net for a Vercel account that has not
 * been logged into in a while. They are public addresses so
 * committing them is fine per the policy in `apps/web/.env.example`.
 */
const DEFAULT_PUBLIC_URLS = {
  progress: 'https://cne6xzs2nk.execute-api.ap-southeast-2.amazonaws.com',
  reminders: 'https://gozpk47qg3.execute-api.ap-southeast-2.amazonaws.com',
  achievements: 'https://gym-achievements.bobosibanda35.workers.dev',
  quests: 'https://yacv0mhiv4.execute-api.ap-southeast-2.amazonaws.com',
} as const;

function fallback(name: string, value: string): Record<string, string> {
  if (process.env[name] !== undefined && process.env[name]!.trim().length > 0) {
    return {};
  }
  return { [`import.meta.env.${name}`]: JSON.stringify(value) };
}

export default defineConfig({
  plugins: [react()],
  define: {
    __BUILD_ID__: JSON.stringify(resolveBuildId()),
    ...fallback('VITE_PROGRESS_API_URL', DEFAULT_PUBLIC_URLS.progress),
    ...fallback('VITE_REMINDERS_API_URL', DEFAULT_PUBLIC_URLS.reminders),
    ...fallback('VITE_ACHIEVEMENTS_API_URL', DEFAULT_PUBLIC_URLS.achievements),
    ...fallback('VITE_QUESTS_API_URL', DEFAULT_PUBLIC_URLS.quests),
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      input: {
        main: './index.html',
        sw: './src/sw/ServiceWorker.ts',
      },
      output: {
        entryFileNames: (chunkInfo) =>
          chunkInfo.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js',
      },
    },
  },
});
