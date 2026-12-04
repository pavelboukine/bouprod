import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { isClientKey } from './src/lib/client-config.ts'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd())
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  if (key && !isClientKey(key)) {
    throw new Error('VITE_SUPABASE_PUBLISHABLE_KEY must be a publishable key or a legacy anon key.')
  }

  return {
    plugins: [react(), tailwindcss()],
    optimizeDeps: { exclude: ['libraw-wasm', '@jsquash/webp/encode.js'] },
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: { host: '127.0.0.1', port: 5174, strictPort: true },
    preview: { host: '127.0.0.1', port: 5174, strictPort: true },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [{ name: 'supabase', test: /node_modules\/@supabase\// }],
          },
        },
      },
    },
  }
})
