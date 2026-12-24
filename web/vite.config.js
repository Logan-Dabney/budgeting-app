import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // npm test: Vitest, in a browser-like jsdom page.
  test: {
    environment: 'jsdom',
    setupFiles: ['test/setup.ts'],
    include: ['test/**/*.test.{js,jsx,ts,tsx}'],
    // test/styles.test.ts reads these as text (?raw); Vitest hands back other CSS empty.
    css: { include: [/styles\.css/, /themes\.css/] },
  },
  server: {
    // During development, API calls go to the local server.
    proxy: { '/api': 'http://localhost:8787' },
  },
});
