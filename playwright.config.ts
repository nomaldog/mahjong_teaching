import { defineConfig, devices } from '@playwright/test';

const address = 'http://127.0.0.1:4173/mahjong_teaching/';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  use: { baseURL: address, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 640 } } },
  ],
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: address,
  },
});
