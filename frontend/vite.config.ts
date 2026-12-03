import { qqqSealedPreviewPlugin } from './qqq-sealed-preview.mjs'
import { mainlineReadonlyPlugin } from './mainline-readonly-plugin.mjs'
import { defineConfig, type ProxyOptions } from 'vite'
import {pathToFileURL} from 'node:url'
import react from '@vitejs/plugin-react'
import path from 'path'

const researchProxy: ProxyOptions = {target:'http://127.0.0.1:4193',changeOrigin:true,configure(proxy){proxy.on('proxyReq',(outgoing,req,res)=>{const hosts=['127.0.0.1:3000','localhost:3000'];const ok=hosts.includes(String(req.headers.host))&&(!req.headers.origin||hosts.some(h=>req.headers.origin==='http://'+h))&&(req.method!=='POST'||Boolean(req.headers.origin)&&String(req.headers['content-type']).startsWith('application/json')&&/^\d+$/.test(String(req.headers['content-length']||''))&&Number(req.headers['content-length'])<=1024);if(!ok){outgoing.destroy();if(!res.headersSent){res.writeHead(403,{'content-type':'application/json'});res.end('{"error":"QQQ_PROXY_ORIGIN_REFUSED"}')}return}if(req.method==='POST')outgoing.setHeader('origin','http://127.0.0.1:4193')})}}

const proxy = {
  '/api/qqq-fixed': researchProxy,
  '/qqq-fixed': researchProxy,
  '/api/qqq-six': researchProxy,
  '/api/qqq-app': researchProxy,
  '/api': {
    target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:4000',
    changeOrigin: true,
  },
  '/ws': {
    target: process.env.VITE_WS_PROXY_TARGET || 'ws://localhost:4000',
    ws: true,
  },
}

export default defineConfig(async () => {
 const adapterURL=pathToFileURL(path.resolve(__dirname,'../backend/scripts/research/qqq-research/feedback_revision/adapter.mjs')).href
 const {feedbackAdapter}=await import(adapterURL)
 const isolated=process.env.FAMS_QQQ_APP_BUILD_ISOLATED==='1'
 const feedbackPlugin=feedbackAdapter(__dirname,{controllerPort:"4011"}).plugin
 const normalFeedbackPlugin={...feedbackPlugin,async transform(code:string,id:string){
  if(id==='\0qqq-accepted-app')return feedbackPlugin.transform(code,id)
  return null
 }}
 return {
  plugins: [mainlineReadonlyPlugin(__dirname), qqqSealedPreviewPlugin(), react(), isolated?feedbackPlugin:normalFeedbackPlugin],
  define: {'import.meta.env.VITE_QQQ_APP_ISOLATED':JSON.stringify(isolated?'1':'0'),...(isolated?{'import.meta.env.VITE_API_BASE':JSON.stringify('http://127.0.0.1:4193')}: {})},
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 3000,
    proxy,
  },
  preview: {
    port: 3000,
    proxy,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return

          if (id.includes('echarts-for-react')) {
            return 'vendor-echarts-react'
          }

          if (id.includes('zrender')) {
            return 'vendor-zrender'
          }

          if (id.includes('echarts/lib') || id.includes('echarts/core') || id.includes('echarts/types')) {
            return 'vendor-echarts-core'
          }

          if (id.includes('echarts/charts')) {
            return 'vendor-echarts-charts'
          }

          if (id.includes('echarts/components')) {
            return 'vendor-echarts-components'
          }

          if (id.includes('echarts/renderers') || id.includes('echarts/features')) {
            return 'vendor-echarts-renderers'
          }

          if (id.includes('antd/es/table') || id.includes('antd/lib/table') || id.includes('rc-table')) {
            return 'vendor-table'
          }

          if (id.includes('antd') || id.includes('@ant-design') || id.includes('rc-')) {
            return 'vendor-antd'
          }

          if (id.includes('react') || id.includes('scheduler')) {
            return 'vendor-react'
          }

          if (id.includes('lodash') || id.includes('dayjs') || id.includes('axios')) {
            return 'vendor-utils'
          }
        },
      },
    },
  },
}
})
