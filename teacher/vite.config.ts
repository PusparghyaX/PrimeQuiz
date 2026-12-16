import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

const configDir = fileURLToPath(new URL('.', import.meta.url));

// Google Analytics is optional. Inject the gtag snippet only when a valid
// VITE_GA_MEASUREMENT_ID is set, so unset builds have no placeholder in
// index.html and Vite emits no undefined env warning.
function googleAnalyticsPlugin(measurementId: string | undefined) {
  const id = measurementId?.trim() ?? '';
  return {
    name: 'primequiz-google-analytics',
    transformIndexHtml(html: string) {
      if (!/^G-[A-Z0-9]+$/.test(id)) return html;
      const snippet = [
        '<script>',
        '  window.dataLayer = window.dataLayer || [];',
        '  function gtag() { window.dataLayer.push(arguments); }',
        '  window.gtag = gtag;',
        "  gtag('js', new Date());",
        `  gtag('config', '${id}');`,
        '</script>',
        `<script async src="https://www.googletagmanager.com/gtag/js?id=${id}"></script>`,
      ].join('\n    ');
      return html.replace('</head>', `    ${snippet}\n  </head>`);
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    googleAnalyticsPlugin(
      process.env.VITE_GA_MEASUREMENT_ID ??
        loadEnv(mode, configDir, 'VITE_').VITE_GA_MEASUREMENT_ID
    ),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/katex/')) return 'math-vendor';
          if (id.includes('/motion/') || id.includes('/framer-motion/')) return 'motion-vendor';
          if (id.includes('/firebase/') || id.includes('/@firebase/')) return 'firebase-vendor';
          if (id.includes('/lucide-react/')) return 'icons-vendor';
          if (
            id.includes('/react/') ||
            id.includes('/react-dom/') ||
            id.includes('/react-router')
          ) {
            return 'react-vendor';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
}));
