import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const configDir = fileURLToPath(new URL('.', import.meta.url));
const DEFAULT_STUDENT_ORIGIN = 'https://primequiz-student.pages.dev';

// Google Analytics is optional. Inject the gtag snippet only when a valid
// VITE_GA_MEASUREMENT_ID is set, so unset builds have no placeholder in
// index.html and Vite emits no undefined env warning.
function googleAnalyticsPlugin(measurementId: string | undefined): Plugin {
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

function escapeHtmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function siteMetadataPlugin(siteUrlRaw: string | undefined, gscTokenRaw: string | undefined): Plugin {
  let normalizedOrigin = DEFAULT_STUDENT_ORIGIN;
  if (siteUrlRaw && siteUrlRaw.trim()) {
    try {
      const parsed = new URL(siteUrlRaw.trim());
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        normalizedOrigin = `${parsed.protocol}//${parsed.host}`;
      }
    } catch {
      // Fall back to default origin if env value is invalid.
    }
  }
  const gscToken = (gscTokenRaw || '').trim();

  return {
    name: 'primequiz-site-metadata',
    transformIndexHtml(html: string) {
      let out = html.split(DEFAULT_STUDENT_ORIGIN).join(normalizedOrigin);
      if (gscToken) {
        out = out.replace(
          /<meta\s+name="google-site-verification"\s+content="[^"]*"\s*\/?>/i,
          `<meta name="google-site-verification" content="${escapeHtmlAttr(gscToken)}" />`
        );
      }
      return out;
    },
    writeBundle(options) {
      if (normalizedOrigin === DEFAULT_STUDENT_ORIGIN) return;
      const outDir = options.dir ? path.resolve(options.dir) : path.resolve(configDir, 'dist');
      for (const file of ['robots.txt', 'sitemap.xml']) {
        const target = path.join(outDir, file);
        if (fs.existsSync(target)) {
          const content = fs.readFileSync(target, 'utf8');
          fs.writeFileSync(target, content.split(DEFAULT_STUDENT_ORIGIN).join(normalizedOrigin), 'utf8');
        }
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, configDir, 'VITE_');
  return {
    plugins: [
      react(),
      tailwindcss(),
      googleAnalyticsPlugin(process.env.VITE_GA_MEASUREMENT_ID ?? env.VITE_GA_MEASUREMENT_ID),
      siteMetadataPlugin(
        process.env.VITE_STUDENT_APP_URL ?? env.VITE_STUDENT_APP_URL,
        process.env.VITE_GSC_VERIFICATION ?? env.VITE_GSC_VERIFICATION
      ),
    ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/katex/')) return 'math-vendor';
          if (id.includes('/motion/') || id.includes('/framer-motion/')) return 'motion-vendor';
          if (id.includes('/lucide-react/')) return 'icons-vendor';
          if (id.includes('/react/') || id.includes('/react-dom/')) return 'react-vendor';
          return undefined;
        },
      },
    },
  },
    server: {
      port: 5174,
      proxy: {
        '/api': {
          target: 'http://localhost:8787',
          changeOrigin: true,
        },
      },
    },
  };
});
