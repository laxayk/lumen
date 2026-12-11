import { defineConfig, devices } from '@playwright/test';

// Runs the web app against the contract-only mock API (scripts/mock-api.mjs) by default.
// Point at a real API instead with E2E_API_URL=http://localhost:4000 (then start it yourself).
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3100);
const MOCK_PORT = Number(process.env.E2E_MOCK_PORT ?? 4010);
const useMock = !process.env.E2E_API_URL;
const apiUrl = process.env.E2E_API_URL ?? `http://localhost:${MOCK_PORT}`;

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.e2e.ts',
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${WEB_PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    ...(useMock
      ? [
          {
            command: 'node scripts/mock-api.mjs',
            env: { PORT: String(MOCK_PORT) },
            url: `http://localhost:${MOCK_PORT}/health`,
            reuseExistingServer: !process.env.CI
          }
        ]
      : []),
    {
      command: `npx next dev -p ${WEB_PORT}`,
      env: { API_URL: apiUrl },
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000
    }
  ]
});
