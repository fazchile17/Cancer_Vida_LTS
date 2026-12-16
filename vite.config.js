import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const local = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      port: Number(local.VITE_PORT || 5173),
      strictPort: true,
      proxy: { '/api': { target: local.VITE_API_PROXY || 'http://127.0.0.1:8787' } },
    },
  }
})
