import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/mahjong_teaching/',
  plugins: [react()],
  test: { include: ['src/**/*.test.ts'] },
});
