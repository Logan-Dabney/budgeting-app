import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // npm test: Vitest, in a browser-like jsdom page.
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.{js,jsx,ts,tsx}'],
  },
  server: {
    // During development, API calls go to the local server.
    proxy: { '/api': 'http://localhost:8787' },
  },
});
