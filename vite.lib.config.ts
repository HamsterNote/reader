import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    lib: {
      entry: { index: 'src/index.ts', lan: 'src/lan/index.ts' },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
      cssFileName: 'style'
    },
    rollupOptions: {
      external: [
        'react',
        'react-dom',
        /^pdfjs-dist(?:\/|$)/,
        /^@hamster-note\//,
        /^@system-ui-js\//
      ]
    }
  }
})
