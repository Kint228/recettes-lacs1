import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { resolve } from 'node:path'

// base './' : fonctionne à la fois sur GitHub Pages (sous-dossier) et dans l'APK Android
export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      input: {
        collecteur: resolve(import.meta.dirname, 'index.html'),
        supervision: resolve(import.meta.dirname, 'supervision.html'),
        contribuable: resolve(import.meta.dirname, 'contribuable.html')
      }
    }
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icone.svg', 'icone-192.png', 'icone-512.png'],
      manifest: {
        name: 'Taxes Lacs 1 · Collecteur',
        short_name: 'Collecteur L1',
        description: 'Encaissement des taxes non fiscales de la commune des Lacs 1 (Aného)',
        lang: 'fr',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#f6f7f4',
        theme_color: '#14532d',
        icons: [
          { src: 'icone-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icone-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icone-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png}'], navigateFallback: 'index.html' }
    })
  ]
})
