import { defineConfig, devices } from '@playwright/test';

declare const process: { env: { MAHJONG_E2E_PORT?: string } };

// Override locally if a manual preview is already running on 4173.
const previewPort = Number(process.env.MAHJONG_E2E_PORT ?? 4173);
if (!Number.isInteger(previewPort) || previewPort < 1 || previewPort > 65535) {
  throw new Error('MAHJONG_E2E_PORT must be a valid TCP port');
}
const address = `http://127.0.0.1:${previewPort}/mahjong_teaching/`;

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  use: { baseURL: address, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 640 } } },
  ],
  webServer: {
    command: `npm run preview -- --host 127.0.0.1 --port ${previewPort} --strictPort --bypass-lock`,
    url: address,
  },
});
