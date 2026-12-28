import { defineConfig } from 'vite'
import tailwind from '@tailwindcss/vite'

export default defineConfig({
  plugins: [tailwind()],
  build: { target: ['chrome111', 'safari16.4', 'firefox128'] },
})
