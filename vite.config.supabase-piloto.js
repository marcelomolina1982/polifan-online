import {defineConfig} from 'vite'
import {resolve} from 'node:path'
export default defineConfig({build:{outDir:'dist-supabase-piloto',rollupOptions:{input:resolve(process.cwd(),'supabase-piloto.html')}}})
