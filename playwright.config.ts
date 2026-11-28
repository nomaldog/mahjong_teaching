import { defineConfig, devices } from '@playwright/test';

declare const process: { env: {
  MAHJONG_E2E_PORT?: string; MAHJONG_E2E_EXTRA_BROWSERS?: string; MAHJONG_E2E_PUBLIC_URL?: string;
} };

// Override locally if a manual preview is already running on 4173.
const previewPort = Number(process.env.MAHJONG_E2E_PORT ?? 4173);
if (!Number.isInteger(previewPort) || previewPort < 1 || previewPort > 65535) {
  throw new Error('MAHJONG_E2E_PORT must be a valid TCP port');
}
const address = `http://127.0.0.1:${previewPort}/mahjong_teaching/`;
const publicUrl = process.env.MAHJONG_E2E_PUBLIC_URL;
if (publicUrl && (new URL(publicUrl).protocol !== 'https:' || !publicUrl.endsWith('/'))) {
  throw new Error('MAHJONG_E2E_PUBLIC_URL must be an HTTPS URL with a trailing slash');
}
const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 } };
const optionalBrowsers = process.env.MAHJONG_E2E_EXTRA_BROWSERS === '1' ? [
  { name: 'chrome', use: { ...desktop, channel: 'chrome' } },
  { name: 'edge', use: { ...desktop, channel: 'msedge' } },
  { name: 'webkit-touch', use: { ...devices['iPhone 13 Mini'], viewport: { width: 360, height: 640 } } },
] : [];

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  use: { baseURL: publicUrl ?? address, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: desktop },
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 640 } } },
    ...optionalBrowsers,
  ],
  webServer: publicUrl ? undefined : {
    command: `npm run preview -- --host 127.0.0.1 --port ${previewPort} --strictPort --bypass-lock`,
    url: address,
  },
});
