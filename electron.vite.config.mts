import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'

// Strict CSP for the packaged UI. Not applied in dev, where Vite's HMR needs inline scripts.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  // Favicons come from any site; extension icons from crx://.
  "img-src 'self' data: https: http: crx:",
  "connect-src 'self'",
  // The interface never embeds pages, plugins or forms that post elsewhere.
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const cspPlugin = (): Plugin => ({
  name: 'browser-ui-csp',
  apply: 'build',
  transformIndexHtml: (html) =>
    html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
})

/**
 * What this build is, baked into the app: the commit it is made from, when,
 * where its releases are published and the public half of the release key.
 * The app's updater compares these with what a release says about itself.
 */
function buildInfo() {
  const git = (...args: string[]) => {
    try {
      return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    } catch {
      return ''
    }
  }
  const remote = git('remote', 'get-url', 'origin')
  const repo = /github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(remote)
  const key = resolve('build/update-key.pub')
  return {
    commit: git('rev-parse', 'HEAD') || 'dev',
    // The release command builds two apps from one code build and gives both the same moment.
    builtAt: Number(process.env.BROWSER_BUILT_AT) || Date.now(),
    repo: repo ? `${repo[1]}/${repo[2]}` : '',
    updateKey: existsSync(key) ? readFileSync(key, 'utf8') : '',
  }
}

export default defineConfig({
  main: {
    define: { __BUILD__: JSON.stringify(buildInfo()) },
    build: {
      // Keep the extension libraries external: they locate their preload scripts
      // inside node_modules at runtime.
      externalizeDeps: true,
    },
  },
  preload: {
    build: {
      // Preloads run sandboxed, so they cannot require() from node_modules.
      // Bundle everything into them.
      externalizeDeps: false,
      rollupOptions: {
        input: {
          index: resolve('src/preload/index.ts'),
          h264: resolve('src/preload/h264.ts'),
          page: resolve('src/preload/page.ts'),
        },
      },
    },
  },
  renderer: {
    root: resolve('src/renderer'),
    build: {
      minify: true,
      rollupOptions: {
        input: resolve('src/renderer/index.html'),
      },
    },
    plugins: [react(), cspPlugin()],
  },
})
