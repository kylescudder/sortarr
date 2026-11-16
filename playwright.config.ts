import { defineConfig } from '@playwright/test'
// Run through `bun run test:e2e`, which provisions a throwaway database and a
// signed-in member, and picks free ports, before Playwright starts.
// Without them (for example when an editor lists the tests) the config still
// loads; e2e/serve.ts and e2e/setup.ts refuse to run.
// localhost, not 127.0.0.1: WebAuthn refuses IP addresses as relying-party
// IDs, and the passkey test needs one. The server still binds 127.0.0.1.
const baseURL = `http://localhost:${process.env.E2E_PORT ?? 0}`
export default defineConfig({
  globalSetup: './e2e/setup.ts',
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  // A committed test.only would silently drop the rest of the suite.
  forbidOnly: !!process.env.CI,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'state/e2e/playwright-report', open: 'never' }],
    // Read by e2e/verify-results.ts after a full run.
    ['json', { outputFile: 'state/e2e/results.json' }]
  ],
  outputDir: 'state/e2e/test-results',
  use: {
    baseURL,
    storageState: 'state/e2e/auth.json',
    screenshot: 'on',
    trace: 'retain-on-failure'
  },
  projects: [
    {
      name: 'desktop',
      use: { browserName: 'chromium', viewport: { width: 1440, height: 1000 } }
    },
    {
      name: 'mobile',
      use: { browserName: 'chromium', viewport: { width: 390, height: 844 } }
    }
  ],
  webServer: {
    command: 'bun e2e/serve.ts',
    url: `${baseURL}/api/health`,
    reuseExistingServer: false
  }
})
