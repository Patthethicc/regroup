import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  // The API answers on the same address as the page, here and in production.
  server: { port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:8000' } },
  // The first versions with light-dark(). For older ones the build rewrites it in a way that can't
  // turn a single block light, so wins would look like losses.
  build: { cssTarget: ['chrome123', 'edge123', 'firefox120', 'safari17.5'] },
  test: { environment: 'jsdom', restoreMocks: true, unstubGlobals: true },
})
