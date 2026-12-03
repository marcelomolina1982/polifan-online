import { defineConfig } from 'vite'
import {resolve} from 'node:path'
import react from '@vitejs/plugin-react'
import case9GuardPlugin from './case9GuardPlugin.js'

// Only the experimental branch gets an isolated, read-only Vercel preview.
// The production app and all other branches preserve the normal entry point.
const stagingPreview=process.env.VERCEL_ENV==='preview' &&
  process.env.VERCEL_GIT_COMMIT_REF==='experiment/ironnest-integrated-20261201'

export default defineConfig({
  plugins: [case9GuardPlugin(), react()],
  ...(stagingPreview?{build:{rollupOptions:{
    input:resolve(process.cwd(),'ironnest-prueba.html')
  }}}:{})
})
