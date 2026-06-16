import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

process.env.NO_PROXY = 'localhost,127.0.0.1'

export default defineConfig({
  plugins: [react()],
  base: '/openoffice/',
  server: {
    port: 5716,
    host: '0.0.0.0',
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:18791',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:18791',
        ws: true,
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
