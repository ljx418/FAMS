/**
 * Build configuration for the G1 isolated preview shell.
 *
 * The shell is built from the same sources as the main application but with its own entry
 * point. It never loads the main `vite.config.ts` research plugins and never starts the
 * normal application. Sources stay in the repository; the build output can be written to the
 * task's native `/work/candidate` directory while node_modules is mounted read only.
 */

import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

const outDir = process.env.FAMS_G1_OUT_DIR || '/work/candidate'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.FAMS_G1_DEV_PORT || 4174),
    strictPort: true,
  },
  build: {
    outDir,
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: path.resolve(__dirname, 'g1-preview.html'),
      output: {
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return
          if (id.includes('echarts-for-react')) return 'vendor-echarts-react'
          if (id.includes('echarts')) return 'vendor-echarts'
          if (id.includes('antd') || id.includes('@ant-design') || id.includes('rc-')) return 'vendor-antd'
          if (id.includes('react') || id.includes('scheduler')) return 'vendor-react'
        },
      },
    },
  },
})
