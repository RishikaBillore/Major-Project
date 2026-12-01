import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './test',
  testMatch: '**/*.spec.mjs',
  timeout: 45000,
  use: {
    baseURL: 'http://127.0.0.1:5181',
    launchOptions: process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}
  },
  webServer: {
    command: 'node test/browser-server.mjs',
    url: 'http://127.0.0.1:5181/api/auth/setup-status',
    reuseExistingServer: false
  }
});
