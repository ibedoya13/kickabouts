import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      // Read the D1 migrations in Node and expose them to the worker under
      // test through an auxiliary TEST_MIGRATIONS binding, so test files can
      // call applyD1Migrations() from 'cloudflare:test'.
      const migrations = await readD1Migrations(
        path.join(__dirname, 'migrations'),
      );

      return {
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            // Runtime-only Google OAuth secrets, faked for tests.
            GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
            GOOGLE_CLIENT_SECRET: 'test-client-secret',
            // Canonical origin: /login asserts the redirect_uri against it.
            APP_ORIGIN: 'https://kickabouts.amarrete.com',
            // The OCR API is faked in the tests by stubbing global fetch, so
            // it only needs a recognizable URL and a credential: a remote URL
            // without a key is a configuration error the Worker fails closed on.
            OCR_API_URL: 'http://ocr-api.test',
            OCR_API_KEY: 'test-ocr-key',
          },
        },
      };
    }),
  ],
});
