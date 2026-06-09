import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Frontend for the ResSniper Control Center.
// Dev: `pnpm dev` serves on :5173 and proxies /api to the Flask dashboard on :8787.
// Prod: `pnpm build` emits ../dashboard/dist, which dashboard.py serves directly.
// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Relative asset URLs so the built SPA works no matter what path Flask mounts it at.
  base: './',
  build: {
    outDir: '../dashboard/dist',
    emptyOutDir: true,
  },
  server: {
    host: true, // expose on LAN/Tailscale for mobile testing during dev
    proxy: {
      '/api': 'http://127.0.0.1:8787',
    },
  },
})
