import path from 'node:path';
import {
  defineWorkersConfig,
  readD1Migrations,
} from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig(async () => {
  // Read the D1 migrations in Node and expose them to the worker under
  // test through an auxiliary TEST_MIGRATIONS binding, so test files can
  // call applyD1Migrations() from 'cloudflare:test'.
  const migrations = await readD1Migrations(path.join(__dirname, 'migrations'));

  return {
    test: {
      poolOptions: {
        workers: {
          wrangler: { configPath: './wrangler.jsonc' },
          miniflare: {
            bindings: {
              TEST_MIGRATIONS: migrations,
              // Runtime-only Google OAuth secrets, faked for tests.
              GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
              GOOGLE_CLIENT_SECRET: 'test-client-secret',
              // Canonical origin: /login asserts the redirect_uri against it.
              APP_ORIGIN: 'https://fulbo.amarrete.com',
            },
          },
        },
      },
    },
  };
});
