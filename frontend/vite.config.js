import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync } from 'fs'

const { version } = JSON.parse(readFileSync('./package.json', 'utf8'))
const apiProxyTarget = process.env.VITE_API_PROXY_TARGET || 'http://localhost:3001'

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(version),
  },
  plugins: [
    react(),
    VitePWA({
      // 'prompt' statt 'autoUpdate': ein neuer Build greift sonst (bei
      // injectManifest ohne skipWaiting) erst, wenn alle PWA-Fenster komplett
      // geschlossen wurden. Mit 'prompt' + useRegisterSW (UpdatePrompt.jsx)
      // kann der Nutzer per Klick sofort neu laden. injectRegister: false, weil
      // useRegisterSW den Service Worker selbst registriert (keine Doppel-
      // Registrierung).
      registerType: 'prompt',
      injectRegister: false,
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      // Screenshots bewusst NICHT über includeAssets in den Precache ziehen —
      // sie werden nur einmalig in der Installations-UI des Browsers gebraucht
      // (manifest.screenshots), nicht im Offline-Betrieb. Vite kopiert sie
      // ohnehin aus public/ nach dist/, also bleiben sie per Netzwerk
      // erreichbar. Vgl. globIgnores unten.
      includeAssets: ['icons/*.png'],
      manifest: {
        name: 'Haushalt',
        short_name: 'Haushalt',
        description: 'Haushalts-Aufgaben-App',
        theme_color: '#a8492a',
        background_color: '#17140f',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
        screenshots: [
          { src: '/screenshots/login.png',     type: 'image/png', form_factor: 'narrow', label: 'Anmeldung' },
          { src: '/screenshots/home.png',      type: 'image/png', form_factor: 'narrow', label: 'Aufgaben-Übersicht' },
          { src: '/screenshots/storage.png',   type: 'image/png', form_factor: 'narrow', label: 'Vorrat' },
          { src: '/screenshots/storage-sort.png', type: 'image/png', form_factor: 'narrow', label: 'Vorrat sortieren' },
          { src: '/screenshots/admin.png',     type: 'image/png', form_factor: 'narrow', label: 'Verwaltung' },
          { src: '/screenshots/task-edit.png', type: 'image/png', form_factor: 'narrow', label: 'Aufgabe bearbeiten' },
          { src: '/screenshots/halloffame.png',type: 'image/png', form_factor: 'narrow', label: 'Ruhmeshalle' },
          { src: '/screenshots/settings.png',  type: 'image/png', form_factor: 'narrow', label: 'Einstellungen' },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
        // Install-Screenshots aus dem Precache halten (rund 1 MB, nur für die
        // Installations-UI relevant). Werden weiter aus dist/ ausgeliefert.
        globIgnores: ['**/screenshots/**'],
      },
    }),
  ],
  server: {
    proxy: {
      '/api': { target: apiProxyTarget, changeOrigin: true },
    },
  },
  preview: {
    // Needed for Playwright e2e tests: `vite preview` serves the production
    // build (with the real service worker active), but has no API proxy by
    // default the way `vite dev` does.
    proxy: {
      '/api': { target: apiProxyTarget, changeOrigin: true },
    },
  },
})
