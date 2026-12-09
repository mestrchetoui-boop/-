import fs from 'fs';
import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

function collectDistFiles(dir: string, baseDir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectDistFiles(full, baseDir, out);
    } else {
      const rel = '/' + path.relative(baseDir, full).replace(/\\/g, '/');
      out.push(rel);
    }
  }
  return out;
}

function korgAutoVersionAndOfflinePlugin(rootDir: string): Plugin {
  return {
    name: 'korg-auto-version-and-offline',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(rootDir, 'dist');
      if (!fs.existsSync(distDir)) return;

      const buildTime = new Date().toISOString();

      // 1. Update buildTime automatically inside dist/version.json on every vite build
      const publicVersionPath = path.resolve(rootDir, 'public/version.json');
      const distVersionPath = path.resolve(distDir, 'version.json');
      let versionPayload: { version: string; versionCode?: number; buildTime: string; notes: string } = {
        version: '1.0.22',
        versionCode: 122,
        buildTime,
        notes: 'تحسينات جديدة وإصلاحات شاملة',
      };
      try {
        if (fs.existsSync(publicVersionPath)) {
          const parsed = JSON.parse(fs.readFileSync(publicVersionPath, 'utf8'));
          versionPayload = {
            version: typeof parsed.version === 'string' ? parsed.version : '1.0.22',
            ...(typeof parsed.versionCode === 'number' ? { versionCode: parsed.versionCode } : {}),
            buildTime,
            notes:
              typeof parsed.notes === 'string'
                ? parsed.notes
                : 'تحسينات جديدة وإصلاحات شاملة',
          };
        }
      } catch {}
      fs.writeFileSync(distVersionPath, JSON.stringify(versionPayload, null, 2) + '\n', 'utf8');

      // 2. Inject fresh cache name + built dist/* assets into dist/sw.js for 100% offline-first
      const distSwPath = path.resolve(distDir, 'sw.js');
      if (fs.existsSync(distSwPath)) {
        const allFiles = collectDistFiles(distDir, distDir).filter((rel) => {
          if (rel === '/sw.js' || rel === '/version.json' || rel === '/korg-offline.html') {
            return false;
          }
          return /\.(html|js|css|json|png|svg|ico|woff2?|webp)$/i.test(rel);
        });
        const precacheList = Array.from(new Set(['/', '/index.html', ...allFiles]));
        let swContent = fs.readFileSync(distSwPath, 'utf8');
        const safeCacheTag = buildTime.replace(/[^0-9A-Za-z_-]/g, '');
        swContent = swContent.replace(
          /let SW_BUILD_TAG = ['"][^'"]+['"];/,
          `let SW_BUILD_TAG = '${safeCacheTag}';`
        );
        swContent = swContent.replace(
          /const PRECACHE_URLS = \[[\s\S]*?\];/,
          `const PRECACHE_URLS = ${JSON.stringify(precacheList, null, 2)};`
        );
        fs.writeFileSync(distSwPath, swContent, 'utf8');
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const isStandalone = mode === 'standalone';

  if (isStandalone) {
    return {
      base: './',
      publicDir: false,
      define: {
        'process.env.NODE_ENV': JSON.stringify('production'),
      },
      plugins: [react(), tailwindcss(), viteSingleFile()],
      resolve: {
        alias: {
          '@': path.resolve(import.meta.dirname, '.'),
        },
      },
      build: {
        outDir: 'standalone',
        emptyOutDir: true,
        sourcemap: false,
        minify: 'terser',
        cssMinify: true,
        terserOptions: {
          compress: {
            drop_debugger: true,
            pure_funcs: ['console.debug'],
          },
          mangle: {
            safari10: true,
          },
          format: {
            comments: false,
          },
        },
      },
    };
  }

  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      viteSingleFile(),
      korgAutoVersionAndOfflinePlugin(import.meta.dirname),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      sourcemap: false,
      minify: 'terser',
      cssMinify: true,
      terserOptions: {
        compress: {
          drop_debugger: true,
          pure_funcs: ['console.debug'],
        },
        mangle: {
          safari10: true,
        },
        format: {
          comments: false,
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
