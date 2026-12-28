import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'

/** The backend's solver turned into JavaScript: "mvnw process-classes -Pweb", which build:phone and dev:phone run. */
const SOLVER = new URL('../ShootingSimulator-Backend/target/web/solver.js', import.meta.url)
const PHONE = new URL('./phone/', import.meta.url)

/** What only the phone version has: its own solver, an icon for the home screen, and working without internet. */
function phone(): Plugin {
  const files = () => {
    if (!existsSync(SOLVER)) throw new Error('The solver is not built for the browser yet: use "npm run build:phone" or "npm run dev:phone".')
    return new Map([
      ['solver.js', readFileSync(SOLVER)],
      ...readdirSync(PHONE).filter((name) => name !== 'sw.js').map((name) => [name, readFileSync(new URL(name, PHONE))] as const),
    ])
  }

  return {
    name: 'phone',
    transformIndexHtml: () => [
      { tag: 'link', attrs: { rel: 'manifest', href: './manifest.webmanifest' }, injectTo: 'head' },
      { tag: 'link', attrs: { rel: 'apple-touch-icon', href: './icon-192.png' }, injectTo: 'head' },
      { tag: 'meta', attrs: { name: 'theme-color', content: '#0b0b0a' }, injectTo: 'head' },
    ],
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const name = request.url?.slice(1).split('?')[0] ?? ''
        const file = files().get(name)
        if (!file) return next()
        response.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : name.endsWith('.png') ? 'image/png' : 'application/manifest+json')
        response.end(file)
      })
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const extra = files()
        for (const [fileName, source] of extra) this.emitFile({ type: 'asset', fileName, source })

        const own = readdirSync(new URL('./public/', import.meta.url))
        const names = ['./', ...new Set([...Object.keys(bundle), ...extra.keys(), ...own])].filter((name) => name !== 'index.html')
        const version = createHash('sha256')
        for (const file of Object.values(bundle)) version.update(file.fileName).update(file.type === 'chunk' ? file.code : file.source)
        for (const source of extra.values()) version.update(source)
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: readFileSync(new URL('sw.js', PHONE), 'utf8')
            .replace('__VERSION__', `shooting-${version.digest('hex').slice(0, 12)}`)
            .replace('__FILES__', JSON.stringify(names, null, 2)),
        })
      },
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  // The phone version is not at the top of its website, so its files are found from where the page is
  base: mode === 'phone' ? './' : '/',
  build: { outDir: mode === 'phone' ? 'dist-phone' : 'dist', target: 'es2022' },
  worker: { format: 'es' as const },
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    mode === 'phone' && phone(),
  ],
}))
