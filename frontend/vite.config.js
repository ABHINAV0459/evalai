import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // While developing, requests to /api go to the backend on port 8000. Online, the hosting site does this.
  server: { proxy: { '/api': 'http://127.0.0.1:8000' } },
})
