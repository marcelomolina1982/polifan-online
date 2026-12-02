import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import {resolve} from 'node:path'

// Isolated test app, never the operational AppV2 entry point.
export default defineConfig({
  plugins:[react()],
  build:{
    outDir:'dist-ironnest-prueba',
    rollupOptions:{input:resolve(process.cwd(),'ironnest-prueba.html')}
  }
})
